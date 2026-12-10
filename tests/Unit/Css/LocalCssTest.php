<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Css;

use OxyHtmlConverter\Css\LocalCssDelivery;
use OxyHtmlConverter\Css\LocalCssPlacement;
use OxyHtmlConverter\Css\LocalCssSplitter;
use OxyHtmlConverter\Import\ImportJournal;
use PHPUnit\Framework\TestCase;

require_once dirname(__DIR__) . '/Import/stubs.php';

final class LocalCssTest extends TestCase
{
    private string $tempBucketDir = '';

    protected function setUp(): void
    {
        parent::setUp();
        remove_all_filters();
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_is_admin'] = false;

        $this->tempBucketDir = sys_get_temp_dir() . '/ohc-css-b-test-' . bin2hex(random_bytes(4));
        mkdir($this->tempBucketDir, 0777, true);
    }

    protected function tearDown(): void
    {
        if ($this->tempBucketDir !== '' && is_dir($this->tempBucketDir)) {
            foreach (glob($this->tempBucketDir . '/*') ?: [] as $file) {
                if (is_file($file)) {
                    @unlink($file);
                }
            }
            @rmdir($this->tempBucketDir);
        }
        remove_all_filters();
        parent::tearDown();
    }

    public function testClassifySelectorPlacementSeparatesLocalSharedAndUnmanaged(): void
    {
        $storeSelectors = [
            ['id' => 'u-site', 'name' => 'site-btn', 'type' => 'class'],
            ['id' => 's-local-1', 'name' => 'ohc-hero-1', 'type' => 'class'],
            ['id' => 's-shared', 'name' => 'ohc-card', 'type' => 'class'],
            ['id' => 's-local-2', 'name' => 'ohc-footer-2', 'type' => 'class'],
            ['id' => 's-orphan', 'name' => 'ohc-orphan', 'type' => 'class'],
        ];

        $registry = [
            'ohc-hero-1' => ['id' => 's-local-1', 'hash' => 'h1', 'cssHash' => 'c1', 'createdByPostId' => 10],
            'ohc-card' => ['id' => 's-shared', 'hash' => 'h2', 'cssHash' => 'c2', 'createdByPostId' => 10],
            'ohc-footer-2' => ['id' => 's-local-2', 'hash' => 'h3', 'cssHash' => 'c3', 'createdByPostId' => 20],
            'ohc-orphan' => ['id' => 's-orphan', 'hash' => 'h4', 'cssHash' => 'c4'],
        ];

        $journals = [
            10 => [
                'createdSelectors' => [
                    ['id' => 's-local-1', 'name' => 'ohc-hero-1'],
                    ['id' => 's-shared', 'name' => 'ohc-card'],
                ],
                'usedSelectors' => [
                    ['id' => 's-local-1', 'name' => 'ohc-hero-1'],
                    ['id' => 's-shared', 'name' => 'ohc-card'],
                ],
            ],
            20 => [
                'createdSelectors' => [
                    ['id' => 's-local-2', 'name' => 'ohc-footer-2'],
                ],
                'usedSelectors' => [
                    ['id' => 's-shared', 'name' => 'ohc-card'],
                    ['id' => 's-local-2', 'name' => 'ohc-footer-2'],
                ],
            ],
        ];

        // Explicit threshold=2 tests the classic 2-page contract; default prevalence threshold is tested separately.
        $classified = LocalCssPlacement::classifySelectorPlacement($registry, $journals, $storeSelectors, 2);

        $this->assertSame(LocalCssPlacement::STATE_UNMANAGED, $classified['states']['u-site']);
        $this->assertSame(LocalCssPlacement::STATE_LOCAL, $classified['states']['s-local-1']);
        $this->assertSame(LocalCssPlacement::STATE_SHARED, $classified['states']['s-shared']);
        $this->assertSame(LocalCssPlacement::STATE_LOCAL, $classified['states']['s-local-2']);
        // Orphaned managed selector with 0 recorded journals fails safe as shared.
        $this->assertSame(LocalCssPlacement::STATE_SHARED, $classified['states']['s-orphan']);

        $this->assertSame(['s-local-1' => 10, 's-local-2' => 20], $classified['localOwners']);
        $this->assertSame([10, 20], $classified['sharedPosts']['s-shared']);
        $this->assertSame(['local' => 2, 'shared' => 2, 'unmanaged' => 1], $classified['counts']);
    }

    public function testPromoteAndDemoteStateTransitionsKeepCountsConsistent(): void
    {
        $classified = LocalCssPlacement::classifySelectorPlacement(
            ['ohc-a' => ['id' => 's-a', 'hash' => 'h1', 'cssHash' => 'c1', 'createdByPostId' => 10]],
            [10 => ['createdSelectors' => [['id' => 's-a', 'name' => 'ohc-a']], 'usedSelectors' => [['id' => 's-a', 'name' => 'ohc-a']]]],
            [['id' => 's-a', 'name' => 'ohc-a', 'type' => 'class']]
        );

        $this->assertSame(LocalCssPlacement::STATE_LOCAL, $classified['states']['s-a']);
        $this->assertSame(1, $classified['counts']['local']);
        $this->assertSame(0, $classified['counts']['shared']);

        $promoted = LocalCssPlacement::promoteSelectorToShared($classified, 's-a', [20, 10]);
        $this->assertSame(LocalCssPlacement::STATE_SHARED, $promoted['states']['s-a']);
        $this->assertSame([10, 20], $promoted['sharedPosts']['s-a']);
        $this->assertArrayNotHasKey('s-a', $promoted['localOwners']);
        $this->assertSame(0, $promoted['counts']['local']);
        $this->assertSame(1, $promoted['counts']['shared']);

        $demoted = LocalCssPlacement::demoteSelectorToLocal($promoted, 's-a', 20);
        $this->assertSame(LocalCssPlacement::STATE_LOCAL, $demoted['states']['s-a']);
        $this->assertSame(20, $demoted['localOwners']['s-a']);
        $this->assertArrayNotHasKey('s-a', $demoted['sharedPosts']);
        $this->assertSame(['s-a'], $demoted['postLocalIds'][20]);
        $this->assertSame(1, $demoted['counts']['local']);
        $this->assertSame(0, $demoted['counts']['shared']);
    }

    public function testResolvePostSelectorIdsCapturesDirectInlineCombinatorAndKeyframes(): void
    {
        $storeSelectors = [
            ['id' => 's-hero', 'name' => 'ohc-hero', 'type' => 'class'],
            ['id' => 's-badge', 'name' => 'ohc-badge', 'type' => 'class'],
            ['id' => 's-other', 'name' => 'ohc-other-page', 'type' => 'class'],
            ['id' => 's-combo', 'name' => ':is(.ohc-hero, div:has(> .ohc-hero)) + .ohc-badge', 'type' => 'custom'],
            ['id' => 's-other-combo', 'name' => '.ohc-other-page:hover .ohc-unused', 'type' => 'custom'],
            ['id' => 's-kf-used', 'name' => '@keyframes ohc-kf-pulse', 'type' => 'custom'],
            ['id' => 's-kf-unused', 'name' => '@keyframes ohc-kf-other', 'type' => 'custom'],
        ];

        $cacheStore = [
            ['id' => 's-hero', 'css' => '.ohc-hero{animation:ohc-kf-pulse 2s infinite;}@media (max-width:767px){.ohc-hero{padding:8px;}}'],
            ['id' => 's-badge', 'css' => '.ohc-badge{color:red;}.ohc-badge:hover{color:blue;}'],
            ['id' => 's-other', 'css' => '.ohc-other-page{display:grid;}'],
            ['id' => 's-combo', 'css' => ':is(.ohc-hero, div:has(> .ohc-hero)) + .ohc-badge{opacity:1;}'],
            ['id' => 's-other-combo', 'css' => '.ohc-other-page:hover .ohc-unused{opacity:0;}'],
            ['id' => 's-kf-used', 'css' => '@keyframes ohc-kf-pulse{from{opacity:.5}to{opacity:1}}'],
            ['id' => 's-kf-unused', 'css' => '@keyframes ohc-kf-other{from{opacity:0}to{opacity:1}}'],
        ];

        $tree = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [
                    [
                        'id' => 2,
                        'data' => [
                            'type' => 'OxygenElements\\Container',
                            'properties' => [
                                'meta' => ['classes' => ['s-hero']],
                            ],
                        ],
                        'children' => [
                            [
                                'id' => 3,
                                'data' => [
                                    'type' => 'OxygenElements\\Text',
                                    'properties' => [
                                        'content' => [
                                            'content' => [
                                                'text' => 'Hello <span class="ohc-badge">New</span>',
                                            ],
                                        ],
                                    ],
                                ],
                                'children' => [],
                            ],
                        ],
                    ],
                ],
            ],
        ];

        $needed = LocalCssPlacement::resolvePostSelectorIds(10, $tree, null, $storeSelectors, $cacheStore);

        $this->assertArrayHasKey('s-hero', $needed);
        $this->assertArrayHasKey('s-badge', $needed);
        $this->assertArrayHasKey('s-combo', $needed);
        $this->assertArrayHasKey('s-kf-used', $needed);
        $this->assertArrayNotHasKey('s-other', $needed);
        $this->assertArrayNotHasKey('s-other-combo', $needed);
        $this->assertArrayNotHasKey('s-kf-unused', $needed);
    }

    public function testSplitterPreservesExactCascadeOrderAndAddsZeroBytesForUniquePages(): void
    {
        $cacheStore = [
            ['id' => 'u-before', 'css' => '.site-base{color:#111;}'],
            ['id' => 's-local-10', 'css' => '.ohc-p10{color:#222;}'],
            ['id' => 's-shared', 'css' => '.ohc-shared{color:#333;}'],
            ['id' => 's-local-20', 'css' => '.ohc-p20{color:#444;}'],
            ['id' => 'u-after', 'css' => '.site-override{color:#555;}'],
        ];

        $classification = [
            'localOwners' => ['s-local-10' => 10, 's-local-20' => 20],
            'unmanagedIds' => ['u-before' => true, 'u-after' => true],
        ];

        // Site-shared CSS excludes BOTH local-only pages (0 bytes added by unique pages!).
        $siteShared = LocalCssSplitter::buildSiteSharedCss($cacheStore, $classification);
        $this->assertSame('.site-base{color:#111;}.ohc-shared{color:#333;}.site-override{color:#555;}', $siteShared);

        // Unmanaged-only CSS excludes ALL plugin selectors.
        $unmanagedOnly = LocalCssSplitter::buildUnmanagedOnlyCss($cacheStore, $classification['unmanagedIds']);
        $this->assertSame('.site-base{color:#111;}.site-override{color:#555;}', $unmanagedOnly);

        // Post 10 scoped CSS preserves exact order: u-before -> s-local-10 -> u-after
        // (user override .site-override stays AFTER .ohc-p10!).
        $post10Css = LocalCssSplitter::buildPostScopedCss($cacheStore, ['s-local-10' => true], $classification['unmanagedIds']);
        $this->assertSame('.site-base{color:#111;}.ohc-p10{color:#222;}.site-override{color:#555;}', $post10Css);
    }

    public function testDeliveryRewritesTagPerPostAutoRebuildsOnStaleHashAndFailsSafe(): void
    {
        $storeSelectors = [
            ['id' => 'u-site', 'name' => 'site-btn', 'type' => 'class'],
            ['id' => 's-p10', 'name' => 'ohc-p10', 'type' => 'class'],
            ['id' => 's-p20', 'name' => 'ohc-p20', 'type' => 'class'],
        ];
        $cacheStore = [
            ['id' => 'u-site', 'css' => '.site-btn{display:inline-flex;}'],
            ['id' => 's-p10', 'css' => '.ohc-p10{padding:24px;}'],
            ['id' => 's-p20', 'css' => '.ohc-p20{margin:40px;}'],
        ];

        $journal = new ImportJournal();
        $journal->recordSelectorsInRegistry([
            'ohc-p10' => ['id' => 's-p10', 'hash' => 'h10', 'cssHash' => 'c10', 'createdByPostId' => 10],
            'ohc-p20' => ['id' => 's-p20', 'hash' => 'h20', 'cssHash' => 'c20', 'createdByPostId' => 20],
        ]);
        $journal->saveCompleted(10, [
            'importId' => 'imp10',
            'createdSelectors' => [['id' => 's-p10', 'name' => 'ohc-p10', 'hash' => 'h10']],
            'usedSelectors' => [['id' => 's-p10', 'name' => 'ohc-p10']],
        ]);
        $journal->saveCompleted(20, [
            'importId' => 'imp20',
            'createdSelectors' => [['id' => 's-p20', 'name' => 'ohc-p20', 'hash' => 'h20']],
            'usedSelectors' => [['id' => 's-p20', 'name' => 'ohc-p20']],
        ]);

        $trees = [
            10 => ['root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => [['id' => 2, 'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => ['s-p10']]]], 'children' => []]]]],
            20 => ['root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => [['id' => 2, 'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => ['s-p20']]]], 'children' => []]]]],
            30 => null, // Non-imported page (e.g. /sample-page/)
        ];

        $currentPosts = [10];
        $isBuilder = false;
        $storeReads = 0;

        $delivery = new LocalCssDelivery(
            fn (): string => $this->tempBucketDir,
            static function () use (&$storeSelectors, &$storeReads): array {
                $storeReads++;
                return $storeSelectors;
            },
            static function () use (&$cacheStore): array {
                return $cacheStore;
            },
            static function () use (&$currentPosts): array {
                return $currentPosts;
            },
            static function (int $pid) use (&$trees): ?array {
                return $trees[$pid] ?? null;
            },
            static function () use (&$isBuilder): bool {
                return $isBuilder;
            },
            $journal
        );

        $origTagV1 = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=aaaaaaaaaaaaaaaa&amp;bd_ver=6.2.3">' . "\n";

        // 1. First load of post 10 builds ohc-post-10-selectors.css containing ONLY u-site + s-p10.
        $rewritten10 = $delivery->filterSelectorsStylesheetTag($origTagV1);
        $this->assertStringContainsString('/ohc-post-10-selectors.css?v=', $rewritten10);
        $this->assertStringContainsString('bd_ver=6.2.3', $rewritten10);
        $post10File = $this->tempBucketDir . '/ohc-post-10-selectors.css';
        $this->assertFileExists($post10File);
        $this->assertSame('.site-btn{display:inline-flex;}.ohc-p10{padding:24px;}', (string) file_get_contents($post10File));
        $readsAfterFirst = $storeReads;

        // 2. Second load of post 10 hits warm manifest fast path (0 store reads!).
        $rewritten10Warm = $delivery->filterSelectorsStylesheetTag($origTagV1);
        $this->assertSame($rewritten10, $rewritten10Warm);
        $this->assertSame($readsAfterFirst, $storeReads);

        // 3. Non-imported post 30 gets ohc-unmanaged-selectors.css (0 bytes of ohc-p10/ohc-p20!).
        $currentPosts = [30];
        $rewritten30 = $delivery->filterSelectorsStylesheetTag($origTagV1);
        $this->assertStringContainsString('/ohc-unmanaged-selectors.css?v=', $rewritten30);
        $this->assertSame('.site-btn{display:inline-flex;}', (string) file_get_contents($this->tempBucketDir . '/ohc-unmanaged-selectors.css'));

        // 4. Multi-post view (e.g., header template 10 + page 20) combines both in exact order.
        $currentPosts = [10, 20];
        $rewrittenMulti = $delivery->filterSelectorsStylesheetTag($origTagV1);
        $this->assertStringContainsString('/ohc-posts-10-20-selectors.css?v=', $rewrittenMulti);
        $this->assertSame(
            '.site-btn{display:inline-flex;}.ohc-p10{padding:24px;}.ohc-p20{margin:40px;}',
            (string) file_get_contents($this->tempBucketDir . '/ohc-posts-10-20-selectors.css')
        );

        // 5. Editing a selector in Oxygen updates selectors.css ?v= hash -> auto-rebuilds!
        $currentPosts = [10];
        $cacheStore[1]['css'] = '.ohc-p10{padding:99px;}';
        $origTagV2 = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=bbbbbbbbbbbbbbbb">' . "\n";
        $rewritten10V2 = $delivery->filterSelectorsStylesheetTag($origTagV2);
        $this->assertStringContainsString('/ohc-post-10-selectors.css?v=', $rewritten10V2);
        $this->assertSame('.site-btn{display:inline-flex;}.ohc-p10{padding:99px;}', (string) file_get_contents($post10File));

        // 6. Builder iframe requests NEVER rewrite the tag.
        $isBuilder = true;
        $this->assertSame($origTagV2, $delivery->filterSelectorsStylesheetTag($origTagV2));
        $isBuilder = false;

        // 7. Disabling via filter returns original tag untouched.
        add_filter('oxy_html_converter_enable_local_css_delivery', static fn (): bool => false);
        $this->assertSame($origTagV2, $delivery->filterSelectorsStylesheetTag($origTagV2));
        remove_all_filters();

        // 8. invalidatePost(10) removes post 10's cached file and manifest entry.
        LocalCssDelivery::invalidatePost(10, $this->tempBucketDir);
        $this->assertFileDoesNotExist($post10File);
    }

    public function testNonImportedPageWithZeroUnmanagedSelectorsEmitsEmptyLinkTag(): void
    {
        $storeSelectors = [
            ['id' => 's-p10', 'name' => 'ohc-p10', 'type' => 'class'],
        ];
        $cacheStore = [
            ['id' => 's-p10', 'css' => '.ohc-p10{padding:24px;}'],
        ];

        $journal = new ImportJournal();
        $journal->recordSelectorsInRegistry([
            'ohc-p10' => ['id' => 's-p10', 'hash' => 'h10', 'cssHash' => 'c10', 'createdByPostId' => 10],
        ]);
        $journal->saveCompleted(10, [
            'importId' => 'imp10',
            'createdSelectors' => [['id' => 's-p10', 'name' => 'ohc-p10', 'hash' => 'h10']],
            'usedSelectors' => [['id' => 's-p10', 'name' => 'ohc-p10']],
        ]);

        $delivery = new LocalCssDelivery(
            fn (): string => $this->tempBucketDir,
            static fn (): array => $storeSelectors,
            static fn (): array => $cacheStore,
            static fn (): array => [99],
            static fn (int $pid): ?array => null,
            static fn (): bool => false,
            $journal
        );

        $origTag = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=cccccccccccccccc">' . "\n";
        $this->assertSame('', $delivery->filterSelectorsStylesheetTag($origTag));
    }

    public function testDeliveryFailsSafeWhenCacheStoreIsEmpty(): void
    {
        $delivery = new LocalCssDelivery(
            fn (): string => $this->tempBucketDir,
            static fn (): array => [['id' => 's1', 'name' => 'ohc-a', 'type' => 'class']],
            static fn (): array => [],
            static fn (): array => [10],
            static fn (int $pid): ?array => null,
            static fn (): bool => false
        );

        $origTag = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=dddddddddddddddd">' . "\n";
        $this->assertSame($origTag, $delivery->filterSelectorsStylesheetTag($origTag));
    }

    public function testPrevalencePromotionThresholdPreventsPrematureSharedBloat(): void
    {
        // Default policy: max(5, ceil(25% of totalImportedPages)).
        $this->assertSame(5, LocalCssPlacement::promotionThreshold(1));
        $this->assertSame(5, LocalCssPlacement::promotionThreshold(10));
        $this->assertSame(5, LocalCssPlacement::promotionThreshold(20));
        $this->assertSame(15, LocalCssPlacement::promotionThreshold(58));
        $this->assertSame(125, LocalCssPlacement::promotionThreshold(500));

        $this->assertFalse(LocalCssPlacement::shouldPromoteToShared(1, 58));
        $this->assertFalse(LocalCssPlacement::shouldPromoteToShared(2, 58));
        $this->assertFalse(LocalCssPlacement::shouldPromoteToShared(14, 58));
        $this->assertTrue(LocalCssPlacement::shouldPromoteToShared(15, 58));
        $this->assertFalse(LocalCssPlacement::shouldPromoteToShared(124, 500));
        $this->assertTrue(LocalCssPlacement::shouldPromoteToShared(125, 500));

        // On a 10-page site (threshold=5): a selector on 2 pages stays local (0B in ohc-site-selectors.css),
        // while a selector on 5 pages promotes to shared!
        $storeSelectors = [
            ['id' => 's-pair', 'name' => 'ohc-pair', 'type' => 'class'],
            ['id' => 's-common', 'name' => 'ohc-common', 'type' => 'class'],
        ];
        $registry = [
            'ohc-pair' => ['id' => 's-pair', 'hash' => 'hp', 'cssHash' => 'cp', 'createdByPostId' => 1],
            'ohc-common' => ['id' => 's-common', 'hash' => 'hc', 'cssHash' => 'cc', 'createdByPostId' => 1],
        ];
        $journals = [];
        for ($p = 1; $p <= 10; $p++) {
            $used = [];
            if ($p <= 2) {
                $used[] = ['id' => 's-pair', 'name' => 'ohc-pair'];
            }
            if ($p <= 5) {
                $used[] = ['id' => 's-common', 'name' => 'ohc-common'];
            }
            $journals[$p] = ['createdSelectors' => [], 'usedSelectors' => $used];
        }

        $classified = LocalCssPlacement::classifySelectorPlacement($registry, $journals, $storeSelectors);
        $this->assertSame(5, $classified['promotionThreshold']);
        $this->assertSame(LocalCssPlacement::STATE_LOCAL, $classified['states']['s-pair']);
        $this->assertSame([1, 2], $classified['localPosts']['s-pair']);
        $this->assertSame(LocalCssPlacement::STATE_SHARED, $classified['states']['s-common']);
        $this->assertSame([1, 2, 3, 4, 5], $classified['sharedPosts']['s-common']);

        $siteShared = LocalCssSplitter::buildSiteSharedCss([
            ['id' => 's-pair', 'css' => '.ohc-pair{color:red;}'],
            ['id' => 's-common', 'css' => '.ohc-common{color:blue;}'],
        ], $classified);
        $this->assertSame('.ohc-common{color:blue;}', $siteShared);
    }

    public function testHandlePlacementTransitionsInvalidatesManifestOnPromotionOrDemotion(): void
    {
        $GLOBALS['__wp_options'][LocalCssPlacement::MANIFEST_OPTION_KEY] = wp_json_encode([
            'version' => 1,
            'sourceHash' => 'abc',
            'bundles' => [
                'posts:10' => ['filename' => 'ohc-post-10-selectors.css', 'hash' => 'h1', 'bytes' => 20],
            ],
        ]);

        // No-op transition only invalidates the triggering post entry.
        LocalCssDelivery::handlePlacementTransitions(
            ['selectors' => ['promotions' => [], 'demotions' => [], 'removals' => [], 'stashes' => [], 'restorations' => []]],
            10,
            'import'
        );
        $afterNoop = json_decode((string) $GLOBALS['__wp_options'][LocalCssPlacement::MANIFEST_OPTION_KEY], true);
        $this->assertSame([], $afterNoop['bundles']);

        // Promotion/demotion transition invalidates the full manifest cleanly.
        LocalCssDelivery::handlePlacementTransitions(
            ['selectors' => ['promotions' => [['id' => 's-1', 'name' => 'ohc-card']], 'demotions' => []]],
            20,
            'import'
        );
        $this->assertArrayNotHasKey(LocalCssPlacement::MANIFEST_OPTION_KEY, $GLOBALS['__wp_options']);
    }
}
