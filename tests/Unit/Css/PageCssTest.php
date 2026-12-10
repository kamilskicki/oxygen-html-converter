<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Css;

use OxyHtmlConverter\Css\PageCssDelivery;
use OxyHtmlConverter\Css\PageCssIndex;
use PHPUnit\Framework\TestCase;
use RuntimeException;

final class PageCssTest extends TestCase
{
    private string $bucketDir = '';

    protected function setUp(): void
    {
        parent::setUp();
        remove_all_filters();
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_options_autoload'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_is_admin'] = false;

        $this->bucketDir = sys_get_temp_dir() . '/ohc-page-css-test-' . bin2hex(random_bytes(4));
        mkdir($this->bucketDir, 0775, true);
    }

    protected function tearDown(): void
    {
        if ($this->bucketDir !== '' && is_dir($this->bucketDir)) {
            @chmod($this->bucketDir, 0775);
            foreach (glob($this->bucketDir . '/*') ?: [] as $file) {
                if (is_file($file)) {
                    @unlink($file);
                }
            }
            @rmdir($this->bucketDir);
        }
        unset($_GET['breakdance_iframe'], $_GET['oxygen_iframe'], $_GET['oxygen'], $_GET['breakdance_browser']);
        remove_all_filters();
        parent::tearDown();
    }

    public function testCacheKeyComputationIsDeterministicAndSensitiveToEveryInput(): void
    {
        $metaA = [
            20 => ['tree' => '{"root":{"id":2}}', 'journal' => '{"v":2}'],
            10 => ['tree' => '{"root":{"id":1}}', 'journal' => ''],
        ];
        $metaAReordered = [
            10 => ['tree' => '{"root":{"id":1}}', 'journal' => ''],
            20 => ['tree' => '{"root":{"id":2}}', 'journal' => '{"v":2}'],
        ];

        $k1 = PageCssDelivery::computeCacheKey('aaaaaaaaaaaa', 'rev000000001', $metaA);
        $k2 = PageCssDelivery::computeCacheKey('aaaaaaaaaaaa', 'rev000000001', $metaAReordered);
        $this->assertSame($k1, $k2, 'Post order must not affect cache key.');
        $this->assertMatchesRegularExpression('/^[a-f0-9]{32}$/', $k1);

        // Changing Oxygen ?v= hash, index rev, tree meta, or journal meta all rotate the key.
        $this->assertNotSame($k1, PageCssDelivery::computeCacheKey('bbbbbbbbbbbb', 'rev000000001', $metaA));
        $this->assertNotSame($k1, PageCssDelivery::computeCacheKey('aaaaaaaaaaaa', 'rev000000002', $metaA));
        $changedTree = $metaA;
        $changedTree[10]['tree'] = '{"root":{"id":99}}';
        $this->assertNotSame($k1, PageCssDelivery::computeCacheKey('aaaaaaaaaaaa', 'rev000000001', $changedTree));
        $changedJournal = $metaA;
        $changedJournal[20]['journal'] = '{"v":3}';
        $this->assertNotSame($k1, PageCssDelivery::computeCacheKey('aaaaaaaaaaaa', 'rev000000001', $changedJournal));
    }

    public function testBundleFilenameIsStableForSingleShortMultiLongMultiAndSite(): void
    {
        $this->assertSame('ohc-site.css', PageCssDelivery::bundleFilenameForPosts([]));
        $this->assertSame('ohc-post-42.css', PageCssDelivery::bundleFilenameForPosts([42]));
        $this->assertSame('ohc-post-42.css', PageCssDelivery::bundleFilenameForPosts([42, 42, 0, -1]));
        $this->assertSame('ohc-posts-5-42.css', PageCssDelivery::bundleFilenameForPosts([42, 5]));

        $manyIds = range(100000, 100020);
        $longName = PageCssDelivery::bundleFilenameForPosts($manyIds);
        $this->assertMatchesRegularExpression('/^ohc-posts-[a-f0-9]{12}\.css$/', $longName);
        $this->assertSame($longName, PageCssDelivery::bundleFilenameForPosts(array_reverse($manyIds)));
    }

    public function testUnattributableManagedCustomSelectorsAreLeftOutOfManagedSetAndAlwaysShipped(): void
    {
        $storeSelectors = [
            ['id' => 'u-site', 'name' => 'site-btn', 'type' => 'class'],
            ['id' => 'm-hero', 'name' => 'ohc-hero', 'type' => 'class'],
            ['id' => 'm-custom-attr', 'name' => '.ohc-hero:hover > span', 'type' => 'custom'],
            ['id' => 'm-custom-bare', 'name' => 'main > section h1', 'type' => 'custom'],
            ['id' => 'm-custom-unmanaged-cls', 'name' => '.site-btn > .icon', 'type' => 'custom'],
            ['id' => 'm-kf', 'name' => '@keyframes ohc-kf-fade', 'type' => 'custom'],
        ];
        $registry = [
            'ohc-hero' => ['id' => 'm-hero', 'hash' => 'h1', 'createdByPostId' => 1],
            '.ohc-hero:hover > span' => ['id' => 'm-custom-attr', 'hash' => 'h2', 'createdByPostId' => 1],
            'main > section h1' => ['id' => 'm-custom-bare', 'hash' => 'h3', 'createdByPostId' => 1],
            '.site-btn > .icon' => ['id' => 'm-custom-unmanaged-cls', 'hash' => 'h4', 'createdByPostId' => 1],
            '@keyframes ohc-kf-fade' => ['id' => 'm-kf', 'hash' => 'h5', 'createdByPostId' => 1],
        ];

        $index = PageCssIndex::build($storeSelectors, $registry);

        $this->assertSame(['m-custom-attr', 'm-hero', 'm-kf'], $index['managed']);
        $this->assertSame(['ohc-hero' => 'm-hero'], $index['classes']);
        $this->assertSame(['m-custom-attr' => '.ohc-hero:hover > span'], $index['custom']);
        $this->assertSame(['ohc-kf-fade' => 'm-kf'], $index['keyframes']);

        // Unattributable managed custom selectors stay out of managed, so buildScopedCss ALWAYS ships them.
        $cacheStore = [
            ['id' => 'u-site', 'css' => '.site-btn{color:#111;}'],
            ['id' => 'm-hero', 'css' => '.ohc-hero{color:#222;}'],
            ['id' => 'm-custom-bare', 'css' => 'main>section h1{margin:0;}'],
            ['id' => 'm-custom-unmanaged-cls', 'css' => '.site-btn>.icon{width:16px;}'],
            ['id' => 'm-custom-attr', 'css' => '.ohc-hero:hover>span{color:#333;}'],
        ];
        $siteOnly = PageCssIndex::buildScopedCss($cacheStore, array_fill_keys($index['managed'], true), []);
        $this->assertSame(
            '.site-btn{color:#111;}main>section h1{margin:0;}.site-btn>.icon{width:16px;}',
            $siteOnly
        );
    }

    public function testKeyframesAndCustomSelectorFixedPointClosureFromIndexAndCacheStoreOnly(): void
    {
        $storeSelectors = [
            ['id' => 'm-a', 'name' => 'ohc-a', 'type' => 'class'],
            ['id' => 'm-b', 'name' => 'ohc-b', 'type' => 'class'],
            ['id' => 'm-c', 'name' => 'ohc-c', 'type' => 'class'],
            ['id' => 'm-rich', 'name' => 'ohc-badge', 'type' => 'class'],
            ['id' => 'm-csscode', 'name' => 'ohc-code', 'type' => 'class'],
            ['id' => 'm-other', 'name' => 'ohc-other', 'type' => 'class'],
            ['id' => 'm-chain-1', 'name' => '.ohc-a > .ohc-b', 'type' => 'custom'],
            ['id' => 'm-chain-2', 'name' => '.ohc-b:hover .ohc-c', 'type' => 'custom'],
            ['id' => 'm-other-custom', 'name' => '.ohc-other:focus', 'type' => 'custom'],
            ['id' => 'm-kf-anim', 'name' => '@keyframes ohc-kf-pulse', 'type' => 'custom'],
            ['id' => 'm-kf-name', 'name' => '@keyframes ohc-kf-slide', 'type' => 'custom'],
            ['id' => 'm-kf-code', 'name' => '@keyframes ohc-kf-spin', 'type' => 'custom'],
            ['id' => 'm-kf-unused', 'name' => '@keyframes ohc-kf-other', 'type' => 'custom'],
            ['id' => 'm-kf-substr', 'name' => '@keyframes ohc-kf-pul', 'type' => 'custom'],
        ];
        $registry = [];
        foreach ($storeSelectors as $s) {
            $registry[$s['name']] = ['id' => $s['id'], 'createdByPostId' => 1];
        }
        $index = PageCssIndex::build($storeSelectors, $registry);

        $cacheStore = [
            ['id' => 'm-a', 'css' => '.ohc-a{animation:ohc-kf-pulse 2s infinite;}'],
            ['id' => 'm-b', 'css' => '.ohc-b{display:flex;}'],
            ['id' => 'm-c', 'css' => '.ohc-c{color:red;}'],
            ['id' => 'm-rich', 'css' => '.ohc-badge{animation-name:ohc-kf-slide}'],
            ['id' => 'm-csscode', 'css' => '.ohc-code{padding:4px;}'],
            ['id' => 'm-other', 'css' => '.ohc-other{animation:ohc-kf-other 1s;}'],
            ['id' => 'm-chain-1', 'css' => '.ohc-a>.ohc-b{gap:8px;}'],
            ['id' => 'm-chain-2', 'css' => '.ohc-b:hover .ohc-c{opacity:.8;}'],
            ['id' => 'm-other-custom', 'css' => '.ohc-other:focus{outline:none;}'],
            ['id' => 'm-kf-anim', 'css' => '@keyframes ohc-kf-pulse{from{opacity:0}to{opacity:1}}'],
            ['id' => 'm-kf-name', 'css' => '@keyframes ohc-kf-slide{to{transform:none}}'],
            ['id' => 'm-kf-code', 'css' => '@keyframes ohc-kf-spin{to{rotate:1turn}}'],
            ['id' => 'm-kf-unused', 'css' => '@keyframes ohc-kf-other{to{opacity:0}}'],
            ['id' => 'm-kf-substr', 'css' => '@keyframes ohc-kf-pul{to{opacity:0}}'],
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
                            'properties' => ['meta' => ['classes' => ['m-a']]],
                        ],
                        'children' => [
                            [
                                'id' => 3,
                                'data' => [
                                    'type' => 'OxygenElements\\Text',
                                    'properties' => [
                                        'content' => ['content' => ['text' => 'Hi <span class="ohc-badge">New</span>']],
                                    ],
                                ],
                                'children' => [],
                            ],
                            [
                                'id' => 4,
                                'data' => [
                                    'type' => 'OxygenElements\\CssCode',
                                    'properties' => [
                                        'content' => ['content' => ['css_code' => '.ohc-code{animation:ohc-kf-spin 1s linear infinite;}']],
                                    ],
                                ],
                                'children' => [],
                            ],
                        ],
                    ],
                ],
            ],
        ];

        $needed = PageCssIndex::resolvePostNeededIds($tree, null, $index, $cacheStore);

        $this->assertArrayHasKey('m-a', $needed);
        $this->assertArrayHasKey('m-rich', $needed);
        $this->assertArrayHasKey('m-csscode', $needed);
        $this->assertArrayHasKey('m-chain-1', $needed, 'Pass 1 matches .ohc-a > .ohc-b');
        $this->assertArrayHasKey('m-chain-2', $needed, 'Pass 2 fixed-point closure matches .ohc-b:hover .ohc-c');
        $this->assertArrayHasKey('m-kf-anim', $needed, 'Matches animation shorthand');
        $this->assertArrayHasKey('m-kf-name', $needed, 'Matches animation-name without trailing semicolon');
        $this->assertArrayHasKey('m-kf-code', $needed, 'Matches animation in CssCode element');
        $this->assertArrayNotHasKey('m-other', $needed);
        $this->assertArrayNotHasKey('m-other-custom', $needed);
        $this->assertArrayNotHasKey('m-kf-unused', $needed);
        $this->assertArrayNotHasKey('m-kf-substr', $needed, 'Partial prefix must not match keyframe name');
    }

    public function testMissPreservesExactOxygenOrderHitSkipsOptionReadsAndJsonDecodeAndStaleSwapIsAtomic(): void
    {
        $storeSelectors = [
            ['id' => 'u-before', 'name' => 'site-base', 'type' => 'class'],
            ['id' => 'm-p10', 'name' => 'ohc-p10', 'type' => 'class'],
            ['id' => 'm-p20', 'name' => 'ohc-p20', 'type' => 'class'],
            ['id' => 'u-after', 'name' => 'site-override', 'type' => 'class'],
        ];
        $registry = [
            'ohc-p10' => ['id' => 'm-p10', 'hash' => 'h10', 'createdByPostId' => 1],
            'ohc-p20' => ['id' => 'm-p20', 'hash' => 'h20', 'createdByPostId' => 1],
        ];
        $GLOBALS['__wp_options'][PageCssIndex::SELECTOR_REGISTRY_OPTION_KEY] = wp_json_encode($registry);
        $built = PageCssIndex::rebuildFromSelectors($storeSelectors);
        $this->assertIsArray($built);
        $this->assertFalse($GLOBALS['__wp_options_autoload'][PageCssIndex::INDEX_OPTION_KEY]);
        $this->assertTrue($GLOBALS['__wp_options_autoload'][PageCssIndex::REV_OPTION_KEY]);

        $cacheStore = [
            ['id' => 'u-before', 'css' => '.site-base{color:#111;}'],
            ['id' => 'm-p10', 'css' => '.ohc-p10{color:#222;}'],
            ['id' => 'm-p20', 'css' => '.ohc-p20{color:#333;}'],
            ['id' => 'u-after', 'css' => '.site-override{color:#444;}'],
        ];
        $fullSelectorsCss = '.site-base{color:#111;}.ohc-p10{color:#222;}.ohc-p20{color:#333;}.site-override{color:#444;}';
        file_put_contents($this->bucketDir . '/selectors.css', $fullSelectorsCss);
        file_put_contents($this->bucketDir . '/oxy-selectors.json', (string) json_encode($cacheStore));

        // Oxygen 6.2.3 stores _oxygen_data wrapped in {"tree_json_string":"..."}.
        $tree10 = ['root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => [['id' => 2, 'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => ['m-p10']]]], 'children' => []]]]];
        $GLOBALS['__wp_post_meta'][10]['_oxygen_data'] = (string) json_encode(['tree_json_string' => (string) json_encode($tree10)]);

        $optionReads = [];
        foreach ([PageCssIndex::INDEX_OPTION_KEY, PageCssIndex::REV_OPTION_KEY, PageCssIndex::SELECTOR_REGISTRY_OPTION_KEY, PageCssIndex::OXYGEN_SELECTORS_OPTION_KEY] as $opt) {
            add_filter('option_' . $opt, static function (mixed $val) use (&$optionReads, $opt): mixed {
                $optionReads[] = $opt;
                return $val;
            });
        }

        $currentPosts = [10];
        $delivery = new PageCssDelivery(['isSingular' => static fn (): bool => true, 
            'bucketDir' => fn (): string => $this->bucketDir,
            'renderedPostIds' => static function () use (&$currentPosts): array {
                return $currentPosts;
            },
        ]);

        $origTagV1 = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=aaaaaaaaaaaaaaaa&amp;bd_ver=6.2.3">' . "\n";

        // 1. MISS: builds exact-order subsequence: u-before -> m-p10 -> u-after (human selector after plugin selector stays AFTER it!).
        $rewrittenV1 = $delivery->filterStylesheetTag($origTagV1);
        $this->assertStringContainsString('/ohc-post-10.css?v=', $rewrittenV1);
        $this->assertStringContainsString('bd_ver=6.2.3', $rewrittenV1);
        $this->assertSame([PageCssIndex::INDEX_OPTION_KEY], $optionReads, 'Miss reads only ohc_page_css_index (never Oxygen selectors option or registry).');

        $bundlePath = $this->bucketDir . '/ohc-post-10.css';
        $this->assertFileExists($bundlePath);
        $bundleContent = (string) file_get_contents($bundlePath);
        $this->assertMatchesRegularExpression('/^\/\*ohc:[a-f0-9]{32}\*\//', $bundleContent);
        $cssOnly = (string) preg_replace('/^\/\*ohc:[a-f0-9]{32}\*\//', '', $bundleContent);
        $this->assertSame('.site-base{color:#111;}.ohc-p10{color:#222;}.site-override{color:#444;}', $cssOnly);

        // Stock selectors.css is untouched (fail-safe invariant).
        $this->assertSame($fullSelectorsCss, (string) file_get_contents($this->bucketDir . '/selectors.css'));

        // 2. HIT: ZERO option reads and ZERO json_decode calls!
        $optionReads = [];
        @json_decode('{invalid-json-sentinel');
        $this->assertSame(JSON_ERROR_SYNTAX, json_last_error());

        $rewrittenHit = $delivery->filterStylesheetTag($origTagV1);
        $this->assertSame($rewrittenV1, $rewrittenHit);
        $this->assertSame([], $optionReads, 'Hit path must perform zero option reads.');
        $this->assertSame(JSON_ERROR_SYNTAX, json_last_error(), 'Hit path must perform zero json_decode() calls.');

        // 3. Stale file is atomically replaced in place (inode swaps via temp+rename, never absent, no leftover .tmp files).
        clearstatcache(true, $bundlePath);
        $inodeBefore = fileinode($bundlePath);
        $cacheStore[1]['css'] = '.ohc-p10{color:#999;}';
        file_put_contents($this->bucketDir . '/oxy-selectors.json', (string) json_encode($cacheStore));

        $origTagV2 = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=bbbbbbbbbbbbbbbb">' . "\n";
        $rewrittenV2 = $delivery->filterStylesheetTag($origTagV2);
        $this->assertNotSame($rewrittenV1, $rewrittenV2);
        $this->assertStringContainsString('/ohc-post-10.css?v=', $rewrittenV2);
        $this->assertFileExists($bundlePath);
        $this->assertStringEndsWith('.site-base{color:#111;}.ohc-p10{color:#999;}.site-override{color:#444;}', (string) file_get_contents($bundlePath));
        clearstatcache(true, $bundlePath);
        $this->assertNotSame($inodeBefore, fileinode($bundlePath), 'Atomic temp+rename swap replaces target inode in place.');
        $this->assertSame([], glob($this->bucketDir . '/*.tmp.*') ?: []);

        // 4. Non-imported page (post 30 with no Oxygen tree/journal) shares ohc-site.css with unmanaged selectors only.
        $currentPosts = [30];
        $siteTag = $delivery->filterStylesheetTag($origTagV2);
        $this->assertStringContainsString('/ohc-site.css?v=', $siteTag);
        $this->assertStringEndsWith('.site-base{color:#111;}.site-override{color:#444;}', (string) file_get_contents($this->bucketDir . '/ohc-site.css'));

        // Second non-imported page (post 31) hits ohc-site.css with 0 option reads and 0 json_decode!
        $currentPosts = [31];
        $optionReads = [];
        @json_decode('{invalid-json-sentinel');
        $siteTagHit = $delivery->filterStylesheetTag($origTagV2);
        $this->assertSame($siteTag, $siteTagHit);
        $this->assertSame([], $optionReads);
        $this->assertSame(JSON_ERROR_SYNTAX, json_last_error());
    }

    public function testEveryFailureModeReturnsOriginalTagByteForByte(): void
    {
        $origTag = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=aaaaaaaaaaaaaaaa&amp;bd_ver=6.2.3">' . "\n";
        $validIndex = [
            'v' => PageCssIndex::SCHEMA_VERSION,
            'rev' => 'rev123456789',
            'managed' => ['m-1'],
            'classes' => ['ohc-a' => 'm-1'],
            'custom' => [],
            'keyframes' => [],
        ];
        $validCache = [['id' => 'm-1', 'css' => '.ohc-a{color:red;}']];

        $makeDelivery = fn (array $overrides = []): PageCssDelivery => new PageCssDelivery(array_merge(['isSingular' => static fn (): bool => true, 
            'bucketDir' => fn (): string => $this->bucketDir,
            'renderedPostIds' => static fn (): array => [10],
            'rawMeta' => static fn (int $pid, string $key): string => '',
            'rev' => static fn (): string => 'rev123456789',
            'index' => static fn (): array => $validIndex,
            'cacheStore' => static fn (): array => $validCache,
            'isBuilderOrAdmin' => static fn (): bool => false,
        ], $overrides));

        // 1. Empty / non-selectors tags.
        $d = $makeDelivery();
        $this->assertSame('', $d->filterStylesheetTag(''));
        $nonSelectors = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/legacy-selectors.css?v=aaaaaaaa">' . "\n";
        $this->assertSame($nonSelectors, $d->filterStylesheetTag($nonSelectors));
        $notLink = '<!-- oxygen selectors disabled -->';
        $this->assertSame($notLink, $d->filterStylesheetTag($notLink));

        // 2. Disabled via oxy_html_converter_page_css_enabled filter.
        add_filter(PageCssDelivery::ENABLED_FILTER, static fn (): bool => false);
        $this->assertSame($origTag, $d->filterStylesheetTag($origTag));
        remove_all_filters();

        // 3. Admin & builder/iframe requests.
        $this->assertSame($origTag, $makeDelivery(['isBuilderOrAdmin' => static fn (): bool => true])->filterStylesheetTag($origTag));
        $GLOBALS['__wp_is_admin'] = true;
        $this->assertTrue(PageCssDelivery::defaultIsBuilderOrAdmin());
        $GLOBALS['__wp_is_admin'] = false;
        $_GET['breakdance_iframe'] = '1';
        $this->assertTrue(PageCssDelivery::defaultIsBuilderOrAdmin());
        unset($_GET['breakdance_iframe']);
        $_GET['oxygen'] = 'builder';
        $this->assertTrue(PageCssDelivery::defaultIsBuilderOrAdmin());
        unset($_GET['oxygen']);

        // 4. Missing/empty rev option.
        $this->assertSame($origTag, $makeDelivery(['rev' => static fn (): ?string => null])->filterStylesheetTag($origTag));
        $this->assertSame($origTag, $makeDelivery(['rev' => static fn (): string => ''])->filterStylesheetTag($origTag));

        // 5. Missing bucket directory.
        $this->assertSame($origTag, $makeDelivery(['bucketDir' => static fn (): ?string => null])->filterStylesheetTag($origTag));
        $this->assertSame($origTag, $makeDelivery(['bucketDir' => static fn (): string => $this->bucketDir . '/nonexistent'])->filterStylesheetTag($origTag));

        // 6. Unwritable bucket directory (skip chmod assertion only if running as real root that ignores 0555).
        $roDir = $this->bucketDir . '/readonly';
        mkdir($roDir, 0555);
        if (!is_writable($roDir)) {
            $this->assertSame($origTag, $makeDelivery(['bucketDir' => static fn (): string => $roDir])->filterStylesheetTag($origTag));
        }
        @chmod($roDir, 0775);
        @rmdir($roDir);

        // 7. Missing index, mismatched rev, or empty cache store.
        $this->assertSame($origTag, $makeDelivery(['index' => static fn (): ?array => null])->filterStylesheetTag($origTag));
        $this->assertSame($origTag, $makeDelivery(['rev' => static fn (): string => 'differentrev'])->filterStylesheetTag($origTag));
        $this->assertSame($origTag, $makeDelivery(['cacheStore' => static fn (): array => []])->filterStylesheetTag($origTag));

        // 8. Any Throwable inside providers returns original tag byte-for-byte.
        $this->assertSame($origTag, $makeDelivery([
            'renderedPostIds' => static function (): array {
                throw new RuntimeException('Simulated Oxygen failure');
            },
        ])->filterStylesheetTag($origTag));
    }

    public function testIndexRebuildFromOptionUpdatePayloadAndCleanupOnCorruptPayload(): void
    {
        $GLOBALS['__wp_options'][PageCssIndex::SELECTOR_REGISTRY_OPTION_KEY] = wp_json_encode([
            'ohc-card' => ['id' => 'm-card', 'hash' => 'hc', 'createdByPostId' => 1],
        ]);

        // Simulate Oxygen saving oxygen_oxy_selectors_json_string via update_option hook (2nd arg = new JSON payload).
        $newPayload = (string) json_encode([
            ['id' => 'u-1', 'name' => 'site-nav', 'type' => 'class'],
            ['id' => 'm-card', 'name' => 'ohc-card', 'type' => 'class'],
        ]);
        PageCssIndex::handleSelectorsOptionSaved('[]', $newPayload);

        $rev1 = PageCssIndex::readRevision();
        $index1 = PageCssIndex::readIndex();
        $this->assertIsString($rev1);
        $this->assertIsArray($index1);
        $this->assertSame($rev1, $index1['rev']);
        $this->assertSame(['m-card'], $index1['managed']);
        $this->assertSame(['ohc-card' => 'm-card'], $index1['classes']);

        // Existing bundle file on disk is NEVER deleted when index rebuilds.
        $bundlePath = $this->bucketDir . '/ohc-post-10.css';
        file_put_contents($bundlePath, '/*ohc:' . str_repeat('a', 32) . '*/.ohc-card{color:red;}');

        // Corrupt option payload deletes both index options (front end falls back cleanly) without touching bundle files.
        PageCssIndex::handleSelectorsOptionSaved($newPayload, '{not-valid-json');
        $this->assertNull(PageCssIndex::readRevision());
        $this->assertNull(PageCssIndex::readIndex());
        $this->assertFileExists($bundlePath, 'Invalidation must never delete served bundle files.');

        // Deleting post 10 removes its own bundle and every multi-post bundle naming it, nothing else.
        $multiPath = $this->bucketDir . '/ohc-posts-5-10-20.css';
        $otherMultiPath = $this->bucketDir . '/ohc-posts-5-100-20.css';
        $sitePath = $this->bucketDir . '/ohc-site.css';
        file_put_contents($multiPath, '/*ohc:' . str_repeat('a', 32) . '*/.a{}');
        file_put_contents($otherMultiPath, '/*ohc:' . str_repeat('a', 32) . '*/.a{}');
        file_put_contents($sitePath, '/*ohc:' . str_repeat('a', 32) . '*/.b{}');
        $this->assertSame(2, PageCssDelivery::deletePostBundles(10, $this->bucketDir));
        $this->assertFileDoesNotExist($bundlePath);
        $this->assertFileDoesNotExist($multiPath);
        $this->assertFileExists($otherMultiPath);
        $this->assertFileExists($sitePath);
    }

    public function testMultiPostViewAndNativeOxygenPageWithNoManagedSelectorsAndActivationRebuild(): void
    {
        $GLOBALS['__wp_options'][PageCssIndex::SELECTOR_REGISTRY_OPTION_KEY] = wp_json_encode([
            'ohc-p10' => ['id' => 'm-p10', 'createdByPostId' => 1],
            'ohc-p20' => ['id' => 'm-p20', 'createdByPostId' => 1],
        ]);
        $GLOBALS['__wp_options'][PageCssIndex::OXYGEN_SELECTORS_OPTION_KEY] = (string) json_encode([
            ['id' => 'm-p10', 'name' => 'ohc-p10', 'type' => 'class'],
            ['id' => 'm-p20', 'name' => 'ohc-p20', 'type' => 'class'],
        ]);

        // Activation rebuilds index from oxygen_oxy_selectors_json_string directly.
        $rebuilt = PageCssIndex::rebuildFromWordPress();
        $this->assertIsArray($rebuilt);
        $this->assertSame(['m-p10', 'm-p20'], $rebuilt['managed']);

        file_put_contents($this->bucketDir . '/oxy-selectors.json', (string) json_encode([
            ['id' => 'm-p10', 'css' => '.ohc-p10{padding:10px;}'],
            ['id' => 'm-p20', 'css' => '.ohc-p20{margin:20px;}'],
        ]));

        $GLOBALS['__wp_post_meta'][10]['_oxygen_data'] = (string) json_encode([
            'root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => [
                ['id' => 2, 'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => ['m-p10']]]], 'children' => []],
            ]],
        ]);
        $GLOBALS['__wp_post_meta'][20]['_ohc_import_journal'] = (string) json_encode([
            'version' => 2,
            'status' => 'completed',
            'usedSelectors' => [['id' => 'm-p20', 'name' => 'ohc-p20']],
        ]);
        // Native Oxygen post 30 has an Oxygen tree with zero managed selectors (and site has 0 unmanaged selectors).
        $GLOBALS['__wp_post_meta'][30]['_oxygen_data'] = (string) json_encode([
            'root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => []],
        ]);

        $posts = [10, 20];
        $delivery = new PageCssDelivery(['isSingular' => static fn (): bool => true, 
            'bucketDir' => fn (): string => $this->bucketDir,
            'renderedPostIds' => static function () use (&$posts): array {
                return $posts;
            },
        ]);
        $origTag = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=1234567890ab" />';

        // Multi-post view creates ohc-posts-10-20.css containing both needed selectors.
        $multiTag = $delivery->filterStylesheetTag($origTag);
        $this->assertStringContainsString('/ohc-posts-10-20.css?v=', $multiTag);
        $this->assertStringEndsWith('.ohc-p10{padding:10px;}.ohc-p20{margin:20px;}', (string) file_get_contents($this->bucketDir . '/ohc-posts-10-20.css'));

        // Native Oxygen post 30 needs 0 managed selectors and site has 0 unmanaged selectors -> empty link tag.
        $posts = [30];
        $this->assertSame('', $delivery->filterStylesheetTag($origTag));
        $this->assertFileExists($this->bucketDir . '/ohc-site.css');

        // Second view of post 30 hits with zero json_decode!
        @json_decode('{invalid');
        $this->assertSame('', $delivery->filterStylesheetTag($origTag));
        $this->assertSame(JSON_ERROR_SYNTAX, json_last_error());
    }

    public function testSelectorsNoImportCreatedOrThatCanMatchWithoutAManagedClassStayUnmanaged(): void
    {
        $store = [
            ['id' => 'm-card', 'name' => 'ohc-card', 'type' => 'class'],
            ['id' => 'h-btn', 'name' => 'btn', 'type' => 'class'],
            ['id' => 'c-list', 'name' => '.ohc-card, .human-tile', 'type' => 'custom'],
            ['id' => 'c-not', 'name' => 'a:not(.ohc-card)', 'type' => 'custom'],
            ['id' => 'c-both', 'name' => '.ohc-card:hover, .ohc-card > a', 'type' => 'custom'],
        ];
        $registry = [
            'ohc-card' => ['id' => 'm-card', 'hash' => 'h', 'createdByPostId' => 5],
            // A human selector an import overwrote: registered, but no import created it.
            'btn' => ['id' => 'h-btn', 'hash' => 'h'],
            '.ohc-card, .human-tile' => ['id' => 'c-list', 'hash' => 'h', 'createdByPostId' => 5],
            'a:not(.ohc-card)' => ['id' => 'c-not', 'hash' => 'h', 'createdByPostId' => 5],
            '.ohc-card:hover, .ohc-card > a' => ['id' => 'c-both', 'hash' => 'h', 'createdByPostId' => 5],
        ];
        $index = PageCssIndex::build($store, $registry);
        $this->assertSame(['c-both', 'm-card'], $index['managed']);

        $cache = [
            ['id' => 'h-btn', 'css' => '.btn{color:red}'],
            ['id' => 'm-card', 'css' => '.ohc-card{color:blue}'],
            ['id' => 'c-list', 'css' => '.ohc-card,.human-tile{gap:1px}'],
            ['id' => 'c-not', 'css' => 'a:not(.ohc-card){top:0}'],
            ['id' => 'c-both', 'css' => '.ohc-card:hover,.ohc-card>a{left:0}'],
        ];
        // A page that uses no imported class still gets every rule that could match on it.
        $css = PageCssIndex::buildScopedCss($cache, array_fill_keys($index['managed'], true), []);
        $this->assertSame('.btn{color:red}.ohc-card,.human-tile{gap:1px}a:not(.ohc-card){top:0}', $css);
    }

    public function testKeyframesAnimatedByAnUnmanagedRuleAndClassAttributesAreResolved(): void
    {
        $store = [
            ['id' => 'm-attr', 'name' => 'ohc-attr', 'type' => 'class'],
            ['id' => 'm-kf', 'name' => '@keyframes ohc-fade', 'type' => 'custom'],
            ['id' => 'm-kf2', 'name' => '@keyframes ohc-unused', 'type' => 'custom'],
        ];
        $registry = [];
        foreach ($store as $s) {
            $registry[$s['name']] = ['id' => $s['id'], 'hash' => 'h', 'createdByPostId' => 5];
        }
        $index = PageCssIndex::build($store, $registry);
        $cache = [
            ['id' => 'h-hero', 'css' => '.hero{animation:ohc-fade 1s}'],
            ['id' => 'm-attr', 'css' => '.ohc-attr{top:0}'],
            ['id' => 'm-kf', 'css' => '@keyframes ohc-fade{to{opacity:1}}'],
            ['id' => 'm-kf2', 'css' => '@keyframes ohc-unused{to{opacity:0}}'],
        ];
        $this->assertSame(['m-kf' => true], PageCssIndex::resolvePostNeededIds(null, null, $index, $cache));

        $tree = ['root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => [[
            'id' => 2,
            'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['settings' => ['advanced' => ['attributes' => [
                ['name' => 'Class', 'value' => 'plain  ohc-attr'],
            ]]]]],
            'children' => [],
        ]]]];
        $needed = PageCssIndex::resolvePostNeededIds($tree, null, $index, $cache);
        ksort($needed);
        $this->assertSame(['m-attr' => true, 'm-kf' => true], $needed);
    }

    public function testNonSingularViewsUnversionedTagsAndABusyBuildLockKeepOxygensTag(): void
    {
        $tag = '<link rel="stylesheet" href="https://example.test/wp-content/uploads/oxygen/css/selectors.css?v=aaaaaaaaaaaaaaaa">' . "\n";
        $index = PageCssIndex::build(
            [['id' => 'm-1', 'name' => 'ohc-a', 'type' => 'class']],
            ['ohc-a' => ['id' => 'm-1', 'hash' => 'h', 'createdByPostId' => 10]]
        );
        $singular = true;
        $delivery = new PageCssDelivery([
            'isSingular' => static function () use (&$singular): bool {
                return $singular;
            },
            'isBuilderOrAdmin' => static fn (): bool => false,
            'bucketDir' => fn (): string => $this->bucketDir,
            'renderedPostIds' => static fn (): array => [10],
            'rawMeta' => static fn (int $id, string $key): string => $key === PageCssDelivery::JOURNAL_META_KEY ? '' : '{"root":{"id":1,"data":{"properties":{"meta":{"classes":["m-1"]}}},"children":[]}}',
            'rev' => static fn (): string => $index['rev'],
            'index' => static fn (): array => $index,
            'cacheStore' => static fn (): array => [['id' => 'm-1', 'css' => '.ohc-a{color:red;}'], ['id' => 'h-1', 'css' => '.x{top:0}']],
        ]);

        $singular = false;
        $this->assertSame($tag, $delivery->filterStylesheetTag($tag), 'Archives and search keep stock CSS: their post set is unbounded.');
        $singular = true;
        $this->assertSame(str_replace('?v=aaaaaaaaaaaaaaaa', '', $tag), $delivery->filterStylesheetTag(str_replace('?v=aaaaaaaaaaaaaaaa', '', $tag)));
        $this->assertSame([], glob($this->bucketDir . '/ohc-*.css') ?: []);

        $lock = fopen($this->bucketDir . '/' . PageCssDelivery::LOCK_FILENAME, 'c');
        $this->assertNotFalse($lock);
        $this->assertTrue(flock($lock, LOCK_EX));
        $this->assertSame($tag, $delivery->filterStylesheetTag($tag), 'A view that loses the build race keeps stock CSS.');
        $this->assertSame([], glob($this->bucketDir . '/ohc-*.css') ?: []);
        flock($lock, LOCK_UN);
        fclose($lock);

        $this->assertStringContainsString('/ohc-post-10.css?v=', $delivery->filterStylesheetTag($tag));
        $this->assertStringEndsWith('.ohc-a{color:red;}.x{top:0}', (string) file_get_contents($this->bucketDir . '/ohc-post-10.css'));
    }
}
