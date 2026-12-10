<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Import\SelectorCanonicalizer;
use OxyHtmlConverter\Import\SelectorDeduplicator;
use OxyHtmlConverter\Tests\TestCase;

final class SelectorDeduplicatorTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_transients'] = [];
        $GLOBALS['__wp_filters'] = [];
        $GLOBALS['__wp_current_user_caps'] = [
            'manage_options' => true,
            'unfiltered_html' => true,
            'edit_pages' => true,
            'edit_posts' => true,
            'edit_post' => true,
            'create_pages' => true,
            'create_posts' => true,
        ];
    }

    /**
     * Build a FakeOxygenRuntime whose htmlToPageHandler parses `<style>` class rules
     * into `$runtime->designStore['selectors']` so cross-import selector creation and
     * reuse mirror Oxygen 6.2's real `Oxygen_Css_Importer`.
     */
    private function makeRealisticRuntime(): FakeOxygenRuntime
    {
        $runtime = new FakeOxygenRuntime();
        $nextSelNum = 1;
        $runtime->htmlToPageHandler = static function (int $postId, string $html, array $args, FakeOxygenRuntime $rt) use (&$nextSelNum): array {
            $created = 0;
            if (preg_match('/<style>([\s\S]*?)<\/style>/i', $html, $sm) === 1) {
                $css = $sm[1];
                if (preg_match_all('/\.([a-zA-Z_-][a-zA-Z0-9_-]*)\s*\{([^}]*)\}/', $css, $rm, PREG_SET_ORDER) > 0) {
                    foreach ($rm as $rule) {
                        $clsName = $rule[1];
                        $body = trim($rule[2]);
                        $existingIdx = null;
                        foreach ($rt->designStore['selectors'] as $idx => $s) {
                            if (($s['name'] ?? '') === $clsName) {
                                $existingIdx = $idx;
                                break;
                            }
                        }
                        $record = [
                            'id' => $existingIdx !== null ? (string) $rt->designStore['selectors'][$existingIdx]['id'] : ('sel-' . ($nextSelNum++)),
                            'name' => $clsName,
                            'type' => 'class',
                            'collection' => (string) ($args['collection'] ?? 'Imported HTML'),
                            'properties' => [
                                'custom_css' => [
                                    'custom_css' => ['breakpoint_base' => ':selector {' . $body . '}'],
                                ],
                            ],
                            'children' => [],
                        ];
                        if ($existingIdx !== null) {
                            $rt->designStore['selectors'][$existingIdx] = $record;
                        } else {
                            $rt->designStore['selectors'][] = $record;
                            $created++;
                        }
                    }
                }
            }

            $importId = '';
            if (preg_match('/\bdata-ohc-import="([^"]+)"/', $html, $im) === 1) {
                $importId = $im[1];
            }
            $classes = [];
            if (preg_match_all('/\bclass="([^"]+)"/', $html, $cm) > 0) {
                foreach ($cm[1] as $cList) {
                    foreach (preg_split('/\s+/', trim($cList)) ?: [] as $tok) {
                        if ($tok !== '') {
                            $classes[] = $tok;
                        }
                    }
                }
            }
            $classes = array_values(array_unique($classes));
            $classIds = [];
            foreach ($rt->designStore['selectors'] as $s) {
                if (in_array($s['name'] ?? '', $classes, true)) {
                    $classIds[] = $s['id'];
                }
            }

            $tree = $rt->trees[$postId] ?? [
                'root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => []],
                '_nextNodeId' => 100,
                'status' => 'exported',
            ];
            $rootId = (int) ($tree['_nextNodeId'] ?? 100);
            $tree['_nextNodeId'] = $rootId + 2;
            $tree['root']['children'][] = [
                'id' => $rootId,
                'data' => [
                    'type' => 'OxygenElements\\Container',
                    'properties' => [
                        'settings' => [
                            'advanced' => [
                                'attributes' => $importId !== '' ? [['name' => 'data-ohc-import', 'value' => $importId]] : [],
                                'classes' => $classIds,
                            ],
                        ],
                    ],
                ],
                'children' => [],
            ];
            $rt->trees[$postId] = $tree;

            return [
                'success' => true,
                'inserted_element_ids' => [$rootId],
                'created_selectors' => $created,
                'created_variables' => 0,
                'created_blocks' => [],
                'warnings' => [],
            ];
        };

        return $runtime;
    }

    public function testCanonicalizerTreatsEquivalentColorsUnitsShorthandsAndOrderAsIdentical(): void
    {
        $canon = new SelectorCanonicalizer();

        $cssA = '.ohc-hero-card-aaaaa { padding-top: 16px; padding-right: 16px; padding-bottom: 16px; padding-left: 16px; color: rgb(255, 255, 255); margin: 0px 0rem; font-weight: bold; background-color: rgba(0, 0, 0, 0); border-top: 1px solid #000000; border-right: 1px solid black; border-bottom: 1px solid rgb(0 0 0 / 1); border-left: 1px solid hsl(0, 0%, 0%); } @media (max-width: 767px) { .ohc-hero-card-aaaaa { font-size: 0.875rem; } }';
        $cssB = '.ohc-about-panel-bbbbb { color: red; color: #fff; font-weight: 700; margin: 0; padding: 16px; border: 1px solid #000; background-color: transparent; } @media (max-width:767px){ .ohc-about-panel-bbbbb { font-size: .875rem; } }';

        $mapA = $canon->extractCanonicalSelectorsFromCss($cssA);
        $mapB = $canon->extractCanonicalSelectorsFromCss($cssB);

        $this->assertArrayHasKey('ohc-hero-card-aaaaa', $mapA);
        $this->assertArrayHasKey('ohc-about-panel-bbbbb', $mapB);
        $this->assertSame(
            $mapA['ohc-hero-card-aaaaa']['canonicalHash'],
            $mapB['ohc-about-panel-bbbbb']['canonicalHash'],
            'Equivalent CSS under different stems, colors, zero-units, shorthand/longhand, and order must hash identically'
        );
    }

    public function testCanonicalizerPreservesUnitSensitiveZeroValuesAndCalc(): void
    {
        $canon = new SelectorCanonicalizer();

        $this->assertSame('0%', $canon->canonicalizeValue('width', '0%'));
        $this->assertSame('0deg', $canon->canonicalizeValue('rotate', '0deg'));
        $this->assertSame('0s', $canon->canonicalizeValue('transition-duration', '0ms'));
        $this->assertSame('.3s', $canon->canonicalizeValue('transition-duration', '300ms'));
        $this->assertSame('calc(100% - 0px)', $canon->canonicalizeValue('width', 'calc(100% - 0px)'));
        $this->assertSame('0px', $canon->canonicalizeValue('flex-basis', '0px'));
    }

    public function testCanonicalizerMatchesLiveOxygenSelectorAndFailsClosedOnUnknownProps(): void
    {
        $canon = new SelectorCanonicalizer();

        $oxygenRecord = [
            'id' => 'human-sel-1',
            'name' => 'brand-flex-row',
            'type' => 'class',
            'properties' => [
                'layout' => [
                    'display' => ['breakpoint_base' => 'flex'],
                    'flex_align' => [
                        'cross_axis' => ['breakpoint_base' => 'center'],
                    ],
                    'gap' => [
                        'row' => ['breakpoint_base' => ['number' => 16, 'unit' => 'px', 'style' => '16px']],
                        'column' => ['breakpoint_base' => ['number' => 16, 'unit' => 'px', 'style' => '16px']],
                    ],
                ],
                'typography' => [
                    'color' => ['breakpoint_base' => '#ffffff'],
                ],
            ],
            'children' => [],
        ];

        $oxyCanon = $canon->canonicalizeOxygenSelectorRecord($oxygenRecord);
        $this->assertNotNull($oxyCanon);

        $incomingMap = $canon->extractCanonicalSelectorsFromCss(
            '.ohc-row-12345 { align-items: center; color: rgb(255, 255, 255); display: flex; gap: 16px; }'
        );
        $this->assertSame($incomingMap['ohc-row-12345']['canonicalHash'], $oxyCanon['canonicalHash']);

        // Unmodeled Oxygen property must fail closed (return null)
        $complexRecord = $oxygenRecord;
        $complexRecord['properties']['background'] = [
            'backgrounds' => [['type' => 'gradient', 'gradient' => 'linear-gradient(red, blue)']],
        ];
        $this->assertNull($canon->canonicalizeOxygenSelectorRecord($complexRecord));
    }

    public function testInlineStaticPageTokensInlinesColorSpaceRadiusAndPreservesFontTokens(): void
    {
        $dedup = new SelectorDeduplicator();
        $css = ".ohc-ft-11111{--ohc-font-inter-11111:\"Inter\", sans-serif}\n"
            . ".ohc-page-abcde{--ohc-color-22222:rgb(185, 28, 28);--ohc-space-33333:16px;--ohc-radius-44444:12px;color:#111;font-family:var(--ohc-font-inter-11111)}\n"
            . ".ohc-card-55555{background-color:var(--ohc-color-22222);border-radius:var(--ohc-radius-44444);padding:var(--ohc-space-33333)}";

        $res = $dedup->inlineStaticPageTokens($css, '', 'ohc-');

        $this->assertSame(3, $res['inlinedCount']);
        $this->assertStringContainsString('--ohc-font-inter-11111:"Inter", sans-serif', $res['css']);
        $this->assertStringContainsString('font-family:var(--ohc-font-inter-11111)', $res['css']);
        $this->assertStringNotContainsString('--ohc-color-22222', $res['css']);
        $this->assertStringNotContainsString('--ohc-space-33333', $res['css']);
        $this->assertStringNotContainsString('--ohc-radius-44444', $res['css']);
        $this->assertStringContainsString('background-color:#b91c1c', $res['css']);
        $this->assertStringContainsString('padding:16px', $res['css']);
        $this->assertStringContainsString('border-radius:12px', $res['css']);
    }

    public function testCrossImportContentAddressedDedupReusesPluginSelectorUnderDifferentStem(): void
    {
        $runtime = $this->makeRealisticRuntime();
        $service = new ImportService($runtime);

        $page1 = DialectPayload::fromArray([
            'html' => '<div class="ohc-page-aaaaa"><p class="ohc-hero-text-11111">Hello</p></div>',
            'css' => ".ohc-page-aaaaa{color:#111}\n.ohc-hero-text-11111{color:rgb(255, 255, 255);padding-top:16px;padding-right:16px;padding-bottom:16px;padding-left:16px}",
            'leftoverCss' => '',
            'report' => [],
        ]);
        $r1 = $service->import($page1, ImportTarget::createDraft('Page 1'));
        $this->assertTrue($r1->success, (string) ($r1->error ?? ''));
        $countAfter1 = count($runtime->designStore['selectors']);
        $this->assertSame(2, $countAfter1);

        // Page 2 has completely different semantic stems & color/shorthand formats, but identical canonical effect
        $page2 = DialectPayload::fromArray([
            'html' => '<div class="ohc-page-bbbbb"><p class="ohc-about-copy-22222">World</p></div>',
            'css' => ".ohc-page-bbbbb{color:#111111}\n.ohc-about-copy-22222{padding:16px;color:#fff}",
            'leftoverCss' => '',
            'report' => [],
        ]);
        $r2 = $service->import($page2, ImportTarget::createDraft('Page 2'));
        $this->assertTrue($r2->success, (string) ($r2->error ?? ''));
        $this->assertSame($countAfter1, count($runtime->designStore['selectors']), 'Equivalent classes under different stems must create 0 new selectors');
        $this->assertSame(2, $r2->counts['reusedSelectors']);
        $this->assertSame(2, $r2->counts['remappedSelectors']);

        // Verify Page 2's markup was remapped to Page 1's existing class names with zero <style>
        $lastCall = end($runtime->htmlToPageCalls);
        $lastFragment = is_array($lastCall) ? (string) ($lastCall['html'] ?? '') : '';
        $this->assertStringContainsString('ohc-page-aaaaa', $lastFragment);
        $this->assertStringContainsString('ohc-hero-text-11111', $lastFragment);
        $this->assertStringNotContainsString('<style>', $lastFragment);
    }

    public function testReimportAddsZeroSelectorsAndVariantAddsOnlyDelta(): void
    {
        $runtime = $this->makeRealisticRuntime();
        $service = new ImportService($runtime);

        $basePayload = DialectPayload::fromArray([
            'html' => '<div class="ohc-page-11111"><div class="ohc-u-disp-aaaaa ohc-btn-bbbbb">Go</div></div>',
            'css' => ".ohc-page-11111{color:#111}\n.ohc-u-disp-aaaaa{display:flex}\n.ohc-btn-bbbbb{background-color:#b91c1c;color:#fff}",
            'leftoverCss' => '',
            'report' => [],
        ]);

        $r1 = $service->import($basePayload, ImportTarget::createDraft('Base Page'));
        $this->assertTrue($r1->success, (string) ($r1->error ?? ''));
        $this->assertSame(3, count($runtime->designStore['selectors']));

        // Stretch 1: Re-importing identical page adds 0 selectors and empty <style>
        $rReimport = $service->import($basePayload, ImportTarget::createDraft('Base Page Copy'));
        $this->assertTrue($rReimport->success, (string) ($rReimport->error ?? ''));
        $this->assertSame(3, count($runtime->designStore['selectors']));
        $this->assertSame(0, $rReimport->counts['createdSelectors']);
        $reimportCall = end($runtime->htmlToPageCalls);
        $this->assertStringNotContainsString('<style>', is_array($reimportCall) ? (string) $reimportCall['html'] : '');

        // Stretch 2: Importing a variant where only the button color changed adds ONLY 1 selector
        $variantPayload = DialectPayload::fromArray([
            'html' => '<div class="ohc-page-22222"><div class="ohc-u-disp-aaaaa ohc-btn-ccccc">Go</div></div>',
            'css' => ".ohc-page-22222{color:#111}\n.ohc-u-disp-aaaaa{display:flex}\n.ohc-btn-ccccc{background-color:#2563eb;color:#fff}",
            'leftoverCss' => '',
            'report' => [],
        ]);
        $rVariant = $service->import($variantPayload, ImportTarget::createDraft('Variant Page'));
        $this->assertTrue($rVariant->success, (string) ($rVariant->error ?? ''));
        $this->assertSame(4, count($runtime->designStore['selectors']), 'Variant page must add ONLY the 1 changed selector');
        $this->assertSame(1, $rVariant->counts['createdSelectors']);
        $this->assertSame(2, $rVariant->counts['reusedSelectors']);
    }

    public function testReusesByteIdenticalHumanSelectorUntouchedAndPreservesOnUndo(): void
    {
        $runtime = $this->makeRealisticRuntime();
        $humanSelector = [
            'id' => 'human-sel-99',
            'name' => 'site-flex-center',
            'type' => 'class',
            'collection' => 'Brand',
            'properties' => [
                'layout' => [
                    'display' => ['breakpoint_base' => 'flex'],
                    'flex_align' => [
                        'cross_axis' => ['breakpoint_base' => 'center'],
                    ],
                ],
            ],
            'children' => [],
        ];
        $runtime->designStore['selectors'][] = $humanSelector;
        $humanHashBefore = ImportJournal::hashValue($humanSelector);

        $service = new ImportService($runtime);
        $payload = DialectPayload::fromArray([
            'html' => '<div class="ohc-page-11111"><div class="ohc-row-22222">Hi</div></div>',
            'css' => ".ohc-page-11111{color:#111}\n.ohc-row-22222{display:flex;align-items:center}",
            'leftoverCss' => '',
            'report' => [],
        ]);

        $r = $service->import($payload, ImportTarget::createDraft('Uses Human Selector'));
        $this->assertTrue($r->success, (string) ($r->error ?? ''));
        $this->assertSame(1, $r->counts['reusedHumanSelectors']);
        $call = end($runtime->htmlToPageCalls);
        $frag = is_array($call) ? (string) $call['html'] : '';
        $this->assertStringContainsString('site-flex-center', $frag);
        $this->assertStringNotContainsString('.ohc-row-22222', $frag);
        // Only ohc-page-11111 was created; human selector stayed untouched
        $this->assertSame(2, count($runtime->designStore['selectors']));
        $this->assertSame($humanHashBefore, ImportJournal::hashValue($runtime->designStore['selectors'][0]));

        // Undo must remove ohc-page-11111 but NEVER remove or mutate the human selector
        $undo = $service->undo((int) $r->postId);
        $this->assertTrue($undo->success, (string) ($undo->error ?? ''));
        $this->assertCount(1, $runtime->designStore['selectors']);
        $this->assertSame('human-sel-99', $runtime->designStore['selectors'][0]['id']);
        $this->assertSame($humanHashBefore, ImportJournal::hashValue($runtime->designStore['selectors'][0]));
    }

    public function testFactorsIncomingClassesAgainstExistingStoreUtilities(): void
    {
        $runtime = $this->makeRealisticRuntime();
        $service = new ImportService($runtime);

        // Page 1 creates two shared utilities ohc-u-pad-11111 and ohc-u-col-22222
        $page1 = DialectPayload::fromArray([
            'html' => '<div class="ohc-page-aaaaa"><div class="ohc-u-pad-11111 ohc-u-col-22222">A</div></div>',
            'css' => ".ohc-page-aaaaa{color:#111}\n.ohc-u-pad-11111{padding:16px}\n.ohc-u-col-22222{color:#fff}",
            'leftoverCss' => '',
            'report' => [],
        ]);
        $r1 = $service->import($page1, ImportTarget::createDraft('Page 1'));
        $this->assertTrue($r1->success, (string) ($r1->error ?? ''));
        $this->assertSame(3, count($runtime->designStore['selectors']));

        // Page 2 has a monolithic class containing ONLY those two utility families -> factored & eliminated completely!
        // Plus a second class containing padding:16px + unique background -> padding factored out!
        $page2 = DialectPayload::fromArray([
            'html' => '<div class="ohc-page-bbbbb"><div class="ohc-banner-33333">B</div><div class="ohc-card-44444">C</div></div>',
            'css' => ".ohc-page-bbbbb{color:#111}\n.ohc-banner-33333{padding-top:16px;padding-right:16px;padding-bottom:16px;padding-left:16px;color:rgb(255, 255, 255)}\n.ohc-card-44444{padding:16px;background-color:#2563eb}",
            'leftoverCss' => '',
            'report' => [],
        ]);
        $r2 = $service->import($page2, ImportTarget::createDraft('Page 2'));
        $this->assertTrue($r2->success, (string) ($r2->error ?? ''));
        // Only ohc-card-44444 (shrunk to background-color:#2563eb) was created!
        $this->assertSame(4, count($runtime->designStore['selectors']));
        $this->assertSame(1, $r2->counts['createdSelectors']);
        $call = end($runtime->htmlToPageCalls);
        $frag = is_array($call) ? (string) $call['html'] : '';
        $this->assertStringNotContainsString('ohc-banner-33333', $frag);
        $this->assertStringContainsString('ohc-u-pad-11111', $frag);
        $this->assertStringContainsString('ohc-u-col-22222', $frag);
        $this->assertStringNotContainsString('padding:16px', $frag);
        $this->assertStringContainsString('background-color:#2563eb', $frag);
    }

    public function testPrevalentPromotionThresholdPartitioning(): void
    {
        $this->assertSame(5, SelectorDeduplicator::computePrevalentMinRefcount(1));
        $this->assertSame(5, SelectorDeduplicator::computePrevalentMinRefcount(20));
        $this->assertSame(25, SelectorDeduplicator::computePrevalentMinRefcount(100));
        $this->assertSame(125, SelectorDeduplicator::computePrevalentMinRefcount(500));

        $canon = new SelectorCanonicalizer();
        $dedup = new SelectorDeduplicator($canon);
        $incoming = $canon->extractCanonicalSelectorsFromCss(
            ".ohc-common-11111{display:flex}\n.ohc-rare-22222{color:#123456}\n.ohc-existing-33333{padding:8px}"
        );

        $refcountsByHash = [
            $incoming['ohc-common-11111']['canonicalHash'] => 24, // 24 + 1 = 25 >= 25 (promotable at N=100)
            $incoming['ohc-rare-22222']['canonicalHash'] => 3,    // 3 + 1 = 4 < 25 (stays page-local!)
            $incoming['ohc-existing-33333']['canonicalHash'] => 1,
        ];
        $part = $dedup->partitionSharedAndLocalSignatures(
            $incoming,
            ['ohc-existing-33333' => true],
            [],
            $refcountsByHash,
            100
        );

        $this->assertContains('ohc-common-11111', $part['reused']);
        $this->assertContains('ohc-existing-33333', $part['reused']);
        $this->assertSame(['ohc-rare-22222'], $part['newLocal']);
    }
}
