<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\OxygenRuntime;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;
use RuntimeException;
use WP_Error;

require_once __DIR__ . '/stubs.php';

final class OxygenRuntimeTest extends TestCase
{
    private OxygenRuntime $runtime;

    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_cleaned_post_cache'] = [];
        $this->runtime = new OxygenRuntime();
    }

    public function testReportsUnsupportedWhenOxygenIsNotLoaded(): void
    {
        $this->assertNull($this->runtime->version());
        $this->assertFalse($this->runtime->isSupported());
        $this->assertNotNull($this->runtime->unsupportedReason());
        $this->assertStringContainsString('Oxygen Builder', (string) $this->runtime->unsupportedReason());
    }

    public function testUnsupportedReasonNamesMissingWordPressAndPhpRequirements(): void
    {
        $oldWpRuntime = new OxygenRuntime('6.8.2', '8.2.0');
        $reasonWp = (string) $oldWpRuntime->unsupportedReason();
        $this->assertStringContainsString('WordPress 6.9 or newer is required (detected 6.8.2)', $reasonWp);
        $this->assertStringContainsString('Oxygen Builder', $reasonWp);

        $oldPhpRuntime = new OxygenRuntime('6.9', '8.1.29');
        $reasonPhp = (string) $oldPhpRuntime->unsupportedReason();
        $this->assertStringContainsString('PHP 8.2 or newer is required (detected 8.1.29)', $reasonPhp);
        $this->assertStringNotContainsString('WordPress 6.9', $reasonPhp);
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testUnsupportedReasonNamesOxygen61AndSuggests09x(): void
    {
        define('__BREAKDANCE_VERSION', '6.1.3');
        define('BREAKDANCE_MODE', 'oxygen');

        $runtime = new OxygenRuntime('6.9', '8.3.0');
        $this->assertFalse($runtime->isSupported());
        $reason = (string) $runtime->unsupportedReason();
        $this->assertStringContainsString('Oxygen Builder 6.2.0 or newer is required (detected 6.1.3)', $reason);
        $this->assertStringContainsString('0.9.x', $reason);
    }

    public function testHtmlToPageReturnsWpErrorWhenUnsupported(): void
    {
        $result = $this->runtime->htmlToPage(1, '<div>Hi</div>');

        $this->assertInstanceOf(WP_Error::class, $result);
        $this->assertNotSame('', $result->get_error_message());
    }

    public function testFallsBackToBuiltinBreakpointsAndNullCssPrefixWithoutVendorFunctions(): void
    {
        $this->assertSame([1119, 1023, 767, 479], $this->runtime->breakpointMaxWidths());
        $this->assertNull($this->runtime->cssPrefix());
        $this->assertSame('classic', $this->runtime->hostResetKind());
        $this->assertNull($this->runtime->hostResetUrl());
        $fallbackTypes = $this->runtime->allowedTargetPostTypes();
        $this->assertContains('page', $fallbackTypes);
        $this->assertContains('oxygen_header', $fallbackTypes);
        $this->assertContains('breakdance_popup', $fallbackTypes);
        $this->assertNotContains('attachment', $fallbackTypes);
        $this->assertNotContains('wp_navigation', $fallbackTypes);
        $this->assertSame('http://example.test/?oxygen=builder&id=42', $this->runtime->builderEditUrl(42));
        $this->assertSame('', $this->runtime->builderEditUrl(0));
    }

    public function testTreeAndDesignStoreApisFailClosedWithoutRawOptionFallbacks(): void
    {
        $calls = [
            'withDesignLock' => fn () => $this->runtime->withDesignLock(static fn (): bool => true),
            'readTree' => fn () => $this->runtime->readTree(10),
            'saveTree' => fn () => $this->runtime->saveTree(['root' => []], 10),
            'readDesignStore' => fn () => $this->runtime->readDesignStore(),
            'saveSelectors' => fn () => $this->runtime->saveSelectors([], []),
            'saveVariables' => fn () => $this->runtime->saveVariables([], []),
        ];

        foreach ($calls as $label => $fn) {
            try {
                $fn();
                $this->fail('Expected RuntimeException (fail closed) for ' . $label);
            } catch (RuntimeException $e) {
                $this->assertStringContainsString('unavailable', strtolower($e->getMessage()));
            }
        }
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testProductionPathsWithVendorApiStubs(): void
    {
        require_once __DIR__ . '/vendor-stubs.php';

        $GLOBALS['__vendor_calls'] = [];
        $GLOBALS['__vendor_mcp_enabled'] = true;
        $GLOBALS['__vendor_ability_enabled'] = true;
        $GLOBALS['__vendor_lock_busy'] = false;
        $GLOBALS['__vendor_lock_acquisitions'] = 0;
        $GLOBALS['__vendor_lock_reentries'] = 0;
        $GLOBALS['__vendor_selectors'] = [['id' => 's1', 'name' => 'btn', 'type' => 'class', 'collection' => 'Default']];
        $GLOBALS['__vendor_selector_collections'] = ['Default'];
        $GLOBALS['__vendor_variables'] = [['id' => 'v1', 'cssVariableName' => 'brand', 'type' => 'color', 'value' => '#000', 'collection' => 'Default']];
        $GLOBALS['__vendor_variable_collections'] = ['Default'];
        $GLOBALS['__vendor_trees'] = [];

        $runtime = new OxygenRuntime();

        // 1. Support & discovery.
        $this->assertSame('6.2.3', $runtime->version());
        $this->assertTrue($runtime->isSupported());
        $this->assertNull($runtime->unsupportedReason());
        $this->assertSame([1119, 1023, 767, 479], $runtime->breakpointMaxWidths());
        $this->assertSame('oxy-site-', $runtime->cssPrefix());
        $this->assertSame('classic', $runtime->hostResetKind());
        $this->assertSame(
            'https://site.test/wp-content/plugins/oxygen/plugin/themeless/normalize.min.css?ver=6.2.3',
            $runtime->hostResetUrl()
        );
        $GLOBALS['__vendor_modern_normalize'] = true;
        $this->assertSame('modern', $runtime->hostResetKind());
        $this->assertSame(
            'https://site.test/wp-content/plugins/oxygen/plugin/themeless/modern-normalize.min.css?ver=6.2.3',
            $runtime->hostResetUrl()
        );
        $GLOBALS['__vendor_modern_normalize'] = false;

        $allowedTypes = $runtime->allowedTargetPostTypes();
        $this->assertContains('page', $allowedTypes);
        $this->assertContains('oxygen_header', $allowedTypes);
        $this->assertContains('oxygen_footer', $allowedTypes);
        $this->assertContains('oxygen_part', $allowedTypes);
        $this->assertContains('breakdance_popup', $allowedTypes);
        $this->assertNotContains('attachment', $allowedTypes);

        $this->assertSame('https://site.test/?oxygen=builder&id=42&via=vendor', $runtime->builderEditUrl(42));

        // MCP disabled gate reports clear reason.
        $GLOBALS['__vendor_mcp_enabled'] = false;
        $this->assertFalse($runtime->isSupported());
        $this->assertStringContainsString('Agents & MCP', (string) $runtime->unsupportedReason());
        $GLOBALS['__vendor_mcp_enabled'] = true;

        // 2. Re-entrant design lock + primary wp_get_ability('oxygen/html-to-page')->execute() path.
        $abilityResult = $runtime->withDesignLock(static function () use ($runtime) {
            return $runtime->htmlToPage(42, '<div data-ohc-import="abc123def456">Hi</div>', [
                'parent_id' => 10,
                'position' => 2,
                'collection' => 'Imported HTML',
                'variables_collection' => 'Imported Vars',
            ]);
        });

        $this->assertIsArray($abilityResult);
        $this->assertSame([100], $abilityResult['inserted_element_ids']);
        $this->assertSame(1, $GLOBALS['__vendor_lock_acquisitions']);
        $this->assertSame(1, $GLOBALS['__vendor_lock_reentries']);

        $abilityExec = array_values(array_filter(
            $GLOBALS['__vendor_calls'],
            static fn (array $c): bool => $c['fn'] === 'ability.execute'
        ));
        $this->assertCount(1, $abilityExec);
        $this->assertSame([
            'post_id' => 42,
            'html' => '<div data-ohc-import="abc123def456">Hi</div>',
            'parent_id' => 10,
            'position' => 2,
            'collection' => 'Imported HTML',
            'variables_collection' => 'Imported Vars',
        ], $abilityExec[0]['input']);

        // 3. Fallback locked function path when Abilities API returns null.
        $GLOBALS['__vendor_ability_enabled'] = false;
        $fallbackResult = $runtime->htmlToPage(42, '<div>Fallback</div>', ['collection' => 'Imported HTML']);
        $this->assertIsArray($fallbackResult);
        $this->assertSame([200], $fallbackResult['inserted_element_ids']);
        $this->assertSame(2, $GLOBALS['__vendor_lock_acquisitions']);

        // 4. Design store read + saveSelectors / saveVariables exact JSON call shapes.
        $store = $runtime->readDesignStore();
        $this->assertCount(1, $store['selectors']);
        $this->assertCount(1, $store['variables']);

        $newSelectors = [['id' => 's2', 'name' => 'hero', 'type' => 'class', 'collection' => 'Custom']];
        $runtime->saveSelectors($newSelectors, ['Custom']);
        $saveSelCalls = array_values(array_filter(
            $GLOBALS['__vendor_calls'],
            static fn (array $c): bool => $c['fn'] === 'saveSelectors'
        ));
        $this->assertCount(1, $saveSelCalls);
        $this->assertSame(
            '{"selectors":[{"id":"s2","name":"hero","type":"class","collection":"Custom"}],"collections":["Custom"]}',
            $saveSelCalls[0]['json']
        );

        $newVars = [['id' => 'v2', 'cssVariableName' => 'accent', 'type' => 'color', 'value' => '#fff', 'collection' => 'Custom']];
        $runtime->saveVariables($newVars, ['Custom']);
        $saveVarCalls = array_values(array_filter(
            $GLOBALS['__vendor_calls'],
            static fn (array $c): bool => $c['fn'] === 'saveVariables'
        ));
        $this->assertCount(1, $saveVarCalls);
        $this->assertSame(
            '{"variables":[{"id":"v2","cssVariableName":"accent","type":"color","value":"#fff","collection":"Custom"}],"collections":["Custom"]}',
            $saveVarCalls[0]['json']
        );

        // 5. Tree read/save and regenerateCss via vendor's regenerate_global_settings_cache.
        $tree = ['root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => []], '_nextNodeId' => 2];
        $runtime->saveTree($tree, 42);
        $this->assertSame($tree, $runtime->readTree(42));

        $runtime->regenerateCss(42);
        $regenFns = array_column($GLOBALS['__vendor_calls'], 'fn');
        $this->assertContains('regenerate_global_settings_cache', $regenFns);
        $this->assertContains('generateCacheForPost', $regenFns);

        // 6. Lock contention throws RuntimeException with vendor's message.
        $GLOBALS['__vendor_lock_busy'] = true;
        try {
            $runtime->withDesignLock(static fn (): bool => true);
            $this->fail('Expected RuntimeException when design lock is busy.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('locked by another request', $e->getMessage());
        }
    }

    /**
     * Regression for C7 MEDIUM-2 (f2df2e2):
     * Exercises the REAL `$wpdb` query path of OxygenRuntime::findReferencedDesignTokensInOtherTrees()
     * with a fake `$wpdb` that records SQL and evaluates row filtering per post_type/post_status,
     * and asserts the in-memory fallback agrees identically.
     *
     * Limitation: because the fake `$wpdb` interprets the SQL string with regexes rather than a real
     * MySQL/MariaDB parser, this unit test cannot catch SQL syntax errors, ambiguous column references,
     * wrong table/column names, or MySQL-specific placeholder/type-coercion issues.
     */
    public function testFindReferencedDesignTokensInOtherTreesWpdbAndFallbackAgreeOnPostTypesAndStatuses(): void
    {
        $postsTable = [
            10 => (object) ['ID' => 10, 'post_type' => 'page', 'post_status' => 'publish', 'post_parent' => 0],
            11 => (object) ['ID' => 11, 'post_type' => 'revision', 'post_status' => 'inherit', 'post_parent' => 10],
            12 => (object) ['ID' => 12, 'post_type' => 'revision', 'post_status' => 'inherit', 'post_parent' => 10, 'post_name' => '10-autosave-v1'],
            13 => (object) ['ID' => 13, 'post_type' => 'revision', 'post_status' => 'inherit', 'post_parent' => 20],
            14 => (object) ['ID' => 14, 'post_type' => 'page', 'post_status' => 'auto-draft', 'post_parent' => 0],
            15 => (object) ['ID' => 15, 'post_type' => 'page', 'post_status' => 'trash', 'post_parent' => 0],
            16 => (object) ['ID' => 16, 'post_type' => 'oxygen_template', 'post_status' => 'publish', 'post_parent' => 0],
            17 => (object) ['ID' => 17, 'post_type' => 'post', 'post_status' => 'draft', 'post_parent' => 0],
        ];

        $metaRows = [
            ['meta_id' => 1, 'post_id' => 10, 'meta_key' => '_oxygen_data', 'meta_value' => '{"classes":["ohc-excluded-self"],"vars":"{var-v-self}"}'],
            ['meta_id' => 2, 'post_id' => 11, 'meta_key' => '_oxygen_data', 'meta_value' => '{"classes":["ohc-own-rev"],"vars":"{var-v-own-rev}"}'],
            ['meta_id' => 3, 'post_id' => 12, 'meta_key' => '_oxygen_data', 'meta_value' => '{"classes":["ohc-autosave"],"vars":"{var-v-autosave}"}'],
            ['meta_id' => 4, 'post_id' => 13, 'meta_key' => '_oxygen_data', 'meta_value' => '{"classes":["ohc-other-rev"],"vars":"{var-v-other-rev}"}'],
            ['meta_id' => 5, 'post_id' => 14, 'meta_key' => '_oxygen_data', 'meta_value' => '{"classes":["ohc-autodraft"],"vars":"{var-v-autodraft}"}'],
            ['meta_id' => 6, 'post_id' => 15, 'meta_key' => '_oxygen_data', 'meta_value' => '{"classes":["ohc-trashed"],"vars":"{var-v-trashed}"}'],
            ['meta_id' => 7, 'post_id' => 16, 'meta_key' => '_oxygen_data', 'meta_value' => '{"classes":["ohc-template"],"vars":"{var-v-template}"}'],
            ['meta_id' => 8, 'post_id' => 17, 'meta_key' => '_oxygen_data', 'meta_value' => '{"classes":["ohc-draft-post"],"vars":"{var-v-draft-post}"}'],
            ['meta_id' => 9, 'post_id' => 17, 'meta_key' => '_other_meta', 'meta_value' => '{"classes":["ohc-wrong-meta"]}'],
        ];

        $fakeWpdb = new class ($postsTable, $metaRows) {
            public string $postmeta = 'wp_postmeta';
            public string $posts = 'wp_posts';
            /** @var list<string> */
            public array $recordedSql = [];

            /**
             * @param array<int, object> $postsTable
             * @param list<array{meta_id: int, post_id: int, meta_key: string, meta_value: string}> $metaRows
             */
            public function __construct(
                private readonly array $postsTable,
                private readonly array $metaRows
            ) {
            }

            public function prepare(string $query, mixed ...$args): string
            {
                $idx = 0;
                return (string) preg_replace_callback('/%[sd]/', static function (array $m) use ($args, &$idx): string {
                    $val = $args[$idx++] ?? '';
                    return $m[0] === '%d' ? (string) (int) $val : "'" . str_replace("'", "\\'", (string) $val) . "'";
                }, $query);
            }

            /**
             * Evaluate the query's actual JOIN and WHERE clauses against the synthetic tables
             * so removing the revision/auto-draft SQL filter causes this fake to return revision rows.
             *
             * @return list<array{meta_id: int, meta_value: string}>
             */
            public function get_results(string $sql, string $output = 'OBJECT'): array
            {
                $this->recordedSql[] = $sql;
                $hasPostsJoin = preg_match('/INNER\s+JOIN\s+wp_posts\s+p\s+ON\s+p\.ID\s*=\s*pm\.post_id/i', $sql) === 1;
                $excludesRevisions = preg_match("/p\.post_type\s*!=\s*'revision'/i", $sql) === 1;
                $excludesAutoDraft = preg_match("/p\.post_status\s*!=\s*'auto-draft'/i", $sql) === 1;
                $excludesTrash = preg_match("/p\.post_status\s*!=\s*'trash'/i", $sql) === 1;
                $metaKey = preg_match("/meta_key\s*=\s*'([^']+)'/i", $sql, $km) === 1 ? $km[1] : '';
                $excludePostId = preg_match('/post_id\s*!=\s*(\d+)/i', $sql, $em) === 1 ? (int) $em[1] : -1;
                $afterMetaId = preg_match('/meta_id\s*>\s*(\d+)/i', $sql, $mm) === 1 ? (int) $mm[1] : 0;
                $limit = preg_match('/LIMIT\s+(\d+)/i', $sql, $lm) === 1 ? (int) $lm[1] : 100;

                $out = [];
                foreach ($this->metaRows as $row) {
                    if ($row['meta_key'] !== $metaKey || $row['post_id'] === $excludePostId || $row['meta_id'] <= $afterMetaId) {
                        continue;
                    }
                    $post = $this->postsTable[$row['post_id']] ?? null;
                    if ($hasPostsJoin) {
                        if ($post === null) {
                            continue;
                        }
                        if ($excludesRevisions && $post->post_type === 'revision') {
                            continue;
                        }
                        if ($excludesAutoDraft && $post->post_status === 'auto-draft') {
                            continue;
                        }
                        if ($excludesTrash && $post->post_status === 'trash') {
                            continue;
                        }
                    }
                    $out[] = ['meta_id' => $row['meta_id'], 'meta_value' => $row['meta_value']];
                    if (count($out) >= $limit) {
                        break;
                    }
                }
                return $out;
            }
        };

        $selectorNeedles = [
            'ohc-excluded-self',
            'ohc-own-rev',
            'ohc-autosave',
            'ohc-other-rev',
            'ohc-autodraft',
            'ohc-trashed',
            'ohc-template',
            'ohc-draft-post',
            'ohc-wrong-meta',
        ];
        $variableNeedles = [
            'v-self',
            'v-own-rev',
            'v-autosave',
            'v-other-rev',
            'v-autodraft',
            'v-trashed',
            'v-template',
            'v-draft-post',
        ];

        $prevWpdb = $GLOBALS['wpdb'] ?? null;
        try {
            // 1. Exercise REAL $wpdb SQL path.
            $GLOBALS['wpdb'] = $fakeWpdb;
            $wpdbResult = $this->runtime->findReferencedDesignTokensInOtherTrees(10, $selectorNeedles, $variableNeedles);

            $this->assertNotEmpty($fakeWpdb->recordedSql);
            $sql = $fakeWpdb->recordedSql[0];
            $this->assertStringContainsString('INNER JOIN wp_posts p ON p.ID = pm.post_id', $sql);
            $this->assertStringContainsString("p.post_type != 'revision'", $sql);
            $this->assertStringContainsString("p.post_status != 'auto-draft'", $sql);
            $this->assertStringNotContainsString("'trash'", $sql);

            $expected = [
                'selectors' => [
                    'ohc-trashed' => true,
                    'ohc-template' => true,
                    'ohc-draft-post' => true,
                ],
                'variables' => [
                    'v-trashed' => true,
                    'v-template' => true,
                    'v-draft-post' => true,
                ],
            ];
            $this->assertSame($expected, $wpdbResult);

            // 2. Exercise in-memory fallback path and assert exact agreement.
            $GLOBALS['wpdb'] = null;
            $GLOBALS['__wp_posts'] = $postsTable;
            $GLOBALS['__wp_post_meta'] = [];
            foreach ($metaRows as $row) {
                $GLOBALS['__wp_post_meta'][$row['post_id']][$row['meta_key']] = $row['meta_value'];
            }
            $fallbackResult = $this->runtime->findReferencedDesignTokensInOtherTrees(10, $selectorNeedles, $variableNeedles);
            $this->assertSame($wpdbResult, $fallbackResult);
        } finally {
            $GLOBALS['wpdb'] = $prevWpdb;
            $GLOBALS['__wp_posts'] = [];
            $GLOBALS['__wp_post_meta'] = [];
        }
    }
}
