<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/stubs.php';

final class UnusedSelectorsCleanupTest extends TestCase
{
    private FakeOxygenRuntime $runtime;
    private ImportJournal $journal;
    private ImportService $service;

    protected function setUp(): void
    {
        parent::setUp();

        remove_all_filters();
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_transients'] = [];
        $GLOBALS['__wp_current_user_id'] = 7;
        $GLOBALS['__wp_next_post_id'] = 100;
        $GLOBALS['__wp_post_type_objects'] = [];

        $this->runtime = new FakeOxygenRuntime();
        $this->journal = new ImportJournal();
        $this->service = new ImportService($this->runtime, new DialectSanitizer(), $this->journal);
    }

    protected function tearDown(): void
    {
        remove_all_filters();
        parent::tearDown();
    }

    public function testFindsUnusedSelectorAndVariableAfterPageDeletedWithoutUndo(): void
    {
        $this->runtime->nextVariablesToCreate = [[
            'id' => 'var-orphan-1',
            'cssVariableName' => 'ohc-accent',
            'type' => 'color',
            'value' => '#2271b1',
        ]];

        $import = $this->service->import(
            new DialectPayload('<div class="ohc-hero">Hello</div>', '.ohc-hero { color: var(--ohc-accent); }'),
            ImportTarget::createDraft('Temporary Landing', 'page')
        );
        $this->assertTrue($import->success);
        $postId = (int) $import->postId;

        // While the page exists, nothing is unused.
        $beforeDelete = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($beforeDelete['success']);
        $this->assertSame(0, $beforeDelete['count']);

        // Permanently delete the page WITHOUT running undo (removes post, meta/journal, and Oxygen tree).
        wp_delete_post($postId, true);
        unset($this->runtime->trees[$postId]);

        $afterDelete = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($afterDelete['success']);
        $this->assertSame(2, $afterDelete['count']);
        $this->assertSame(1, $afterDelete['selectorCount']);
        $this->assertSame(1, $afterDelete['variableCount']);

        $selItem = $afterDelete['items'][0];
        $this->assertSame('selector', $selItem['kind']);
        $this->assertSame($postId, $selItem['createdByPostId']);
        $this->assertFalse($selItem['createdByPostExists']);
        $this->assertFalse($selItem['edited']);
        $this->assertTrue($selItem['selectedByDefault']);

        $varItem = $afterDelete['items'][1];
        $this->assertSame('variable', $varItem['kind']);
        $this->assertSame('var-orphan-1', $varItem['id']);
        $this->assertSame('ohc-accent', $varItem['name']);
        $this->assertSame($postId, $varItem['createdByPostId']);
        $this->assertFalse($varItem['edited']);
        $this->assertTrue($varItem['selectedByDefault']);
    }

    public function testClassSharedByAnotherPostJournalOrTreeIsNotFound(): void
    {
        $this->configureNamedSelectorImporter('ohc-shared', 'sel-shared');

        $importA = $this->service->import(
            new DialectPayload('<div class="ohc-shared">A</div>', '.ohc-shared { display: flex; }'),
            ImportTarget::createDraft('Page A', 'page')
        );
        $this->assertTrue($importA->success);
        $postA = (int) $importA->postId;

        $importB = $this->service->import(
            new DialectPayload('<div class="ohc-shared">B</div>', '.ohc-shared { display: flex; }'),
            ImportTarget::createDraft('Page B', 'page')
        );
        $this->assertTrue($importB->success);
        $postB = (int) $importB->postId;

        // Delete Page A without undo; Page B still uses ohc-shared (both journal and tree).
        wp_delete_post($postA, true);
        unset($this->runtime->trees[$postA]);

        $result = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($result['success']);
        $this->assertSame(0, $result['count']);

        // Even if Page B's journal is cleared, Page B's Oxygen tree still references ohc-shared.
        $this->journal->delete($postB);
        $resultTreeOnly = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($resultTreeOnly['success']);
        $this->assertSame(0, $resultTreeOnly['count']);
    }

    public function testClassReferencedOnlyByTrashedPostTreeIsNotFoundWhileRevisionDoesNotBlock(): void
    {
        $this->configureNamedSelectorImporter('ohc-trashed', 'sel-trashed');

        $import = $this->service->import(
            new DialectPayload('<div class="ohc-trashed">Keep me</div>', '.ohc-trashed { color: green; }'),
            ImportTarget::createDraft('Trashed Page', 'page')
        );
        $this->assertTrue($import->success);
        $postId = (int) $import->postId;

        // Remove the journal to prove the Oxygen tree scan alone protects trashed posts.
        $this->journal->delete($postId);
        wp_update_post(['ID' => $postId, 'post_status' => 'trash']);

        $whileTrashed = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($whileTrashed['success']);
        $this->assertSame(0, $whileTrashed['count'], 'Trashed posts must count as references so restoring them never loses classes.');

        // Now permanently delete the trashed page, leaving ONLY a WordPress revision with a stale copy of the tree.
        $treeCopy = $this->runtime->trees[$postId];
        wp_delete_post($postId, true);
        unset($this->runtime->trees[$postId]);

        $revId = (int) wp_insert_post(['post_type' => 'revision', 'post_status' => 'inherit', 'post_title' => 'Old Revision']);
        $this->runtime->trees[$revId] = $treeCopy;

        $afterPermanentDelete = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($afterPermanentDelete['success']);
        $this->assertSame(1, $afterPermanentDelete['count']);
        $this->assertSame('sel-trashed', $afterPermanentDelete['items'][0]['id']);
    }

    public function testClassReferencedByActiveSelectorChildOrCtxRuleIsNotFound(): void
    {
        $this->runtime->designStore['selectors'] = [
            [
                'id' => 'sel-active',
                'name' => 'ohc-card',
                'type' => 'class',
                'collection' => 'Imported HTML',
                'properties' => ['breakpoint_base' => ['layout' => ['display' => 'flex']]],
                'children' => [
                    ['selector' => ':hover .ohc-icon', 'properties' => ['opacity' => '1']],
                ],
            ],
            [
                'id' => 'sel-child-ref',
                'name' => 'ohc-icon',
                'type' => 'class',
                'collection' => 'Imported HTML',
                'properties' => ['breakpoint_base' => ['opacity' => '0.5']],
                'children' => [],
            ],
            [
                'id' => 'sel-ctx-rule',
                'name' => '.ohc-card:hover .ohc-label',
                'type' => 'selector',
                'collection' => 'Imported HTML',
                'properties' => ['breakpoint_base' => ['typography' => ['color' => '#000']]],
                'children' => [],
            ],
            [
                'id' => 'sel-truly-unused',
                'name' => 'ohc-orphan',
                'type' => 'class',
                'collection' => 'Imported HTML',
                'properties' => ['breakpoint_base' => ['typography' => ['color' => '#999']]],
                'children' => [],
            ],
        ];

        $this->journal->recordSelectorsInRegistry([
            'ohc-card' => ['id' => 'sel-active', 'hash' => ImportJournal::hashValue($this->runtime->designStore['selectors'][0]), 'cssHash' => '', 'createdByPostId' => 101],
            'ohc-icon' => ['id' => 'sel-child-ref', 'hash' => ImportJournal::hashValue($this->runtime->designStore['selectors'][1]), 'cssHash' => '', 'createdByPostId' => 101],
            '.ohc-card:hover .ohc-label' => ['id' => 'sel-ctx-rule', 'hash' => ImportJournal::hashValue($this->runtime->designStore['selectors'][2]), 'cssHash' => '', 'createdByPostId' => 101],
            'ohc-orphan' => ['id' => 'sel-truly-unused', 'hash' => ImportJournal::hashValue($this->runtime->designStore['selectors'][3]), 'cssHash' => '', 'createdByPostId' => 101],
        ]);

        // Page 101 only attaches ohc-card in its Oxygen tree; ohc-icon and the ctx rule are referenced via ohc-card.
        $p1 = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Active Page']);
        $this->runtime->trees[$p1] = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [[
                    'id' => 2,
                    'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => ['ohc-card']]]],
                    'children' => [],
                ]],
            ],
            '_nextNodeId' => 3,
        ];

        $res = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($res['success']);
        $this->assertSame(['sel-truly-unused'], array_column($res['items'], 'id'));
    }

    public function testEditedClassIsListedButFlaggedAndUnselectedByDefault(): void
    {
        $this->configureNamedSelectorImporter('ohc-edited', 'sel-edited');

        $import = $this->service->import(
            new DialectPayload('<div class="ohc-edited">Edit me</div>', '.ohc-edited { color: red; }'),
            ImportTarget::createDraft('Edited Page', 'page')
        );
        $this->assertTrue($import->success);
        $postId = (int) $import->postId;

        // User edits the class in Oxygen Builder, then deletes the page without undo.
        $this->runtime->designStore['selectors'][0]['properties']['breakpoint_base']['typography']['color'] = '#112233';
        wp_delete_post($postId, true);
        unset($this->runtime->trees[$postId]);

        $res = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($res['success']);
        $this->assertSame(1, $res['count']);
        $this->assertSame(1, $res['editedCount']);
        $this->assertSame('sel-edited', $res['items'][0]['id']);
        $this->assertTrue($res['items'][0]['edited']);
        $this->assertFalse($res['items'][0]['selectedByDefault']);
    }

    public function testStalePreviewIdsThatBecameUsedAreNotRemoved(): void
    {
        $this->runtime->designStore['selectors'] = [
            [
                'id' => 'sel-now-used',
                'name' => 'ohc-now-used',
                'type' => 'class',
                'collection' => 'Imported HTML',
                'properties' => ['breakpoint_base' => ['typography' => ['color' => 'red']]],
                'children' => [],
            ],
            [
                'id' => 'sel-still-unused',
                'name' => 'ohc-still-unused',
                'type' => 'class',
                'collection' => 'Imported HTML',
                'properties' => ['breakpoint_base' => ['typography' => ['color' => 'blue']]],
                'children' => [],
            ],
        ];
        $this->journal->recordSelectorsInRegistry([
            'ohc-now-used' => ['id' => 'sel-now-used', 'hash' => ImportJournal::hashValue($this->runtime->designStore['selectors'][0]), 'cssHash' => '', 'createdByPostId' => 55],
            'ohc-still-unused' => ['id' => 'sel-still-unused', 'hash' => ImportJournal::hashValue($this->runtime->designStore['selectors'][1]), 'cssHash' => '', 'createdByPostId' => 55],
        ]);

        // Preview finds both classes as unused.
        $preview = $this->service->findUnusedImportedSelectors();
        $this->assertSame(2, $preview['count']);

        // Before the user confirms removal, another page starts using ohc-now-used.
        $livePageId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'New Consumer']);
        $this->runtime->trees[$livePageId] = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [[
                    'id' => 2,
                    'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => ['ohc-now-used']]]],
                    'children' => [],
                ]],
            ],
            '_nextNodeId' => 3,
        ];

        $removal = $this->service->removeUnusedImportedSelectors(['sel-now-used', 'sel-still-unused']);
        $this->assertTrue($removal['success']);
        $this->assertSame(1, $removal['removedCount']);
        $this->assertSame(['sel-still-unused'], array_column($removal['removed'], 'id'));
        $this->assertSame(['sel-now-used'], $removal['skippedIds']);
        $this->assertCount(1, $this->runtime->regeneratedPostIds);
        $this->assertSame([0], $this->runtime->regeneratedPostIds);

        // sel-now-used MUST survive in Oxygen's design store and registry; sel-still-unused is dropped.
        $this->assertSame(['sel-now-used'], array_column($this->runtime->designStore['selectors'], 'id'));
        $reg = $this->journal->readSelectorRegistry();
        $this->assertArrayHasKey('ohc-now-used', $reg);
        $this->assertArrayNotHasKey('ohc-still-unused', $reg);
    }

    public function testRestoreLastCleanupBringsRecordsBackByteIdenticalAndRestoresRegistry(): void
    {
        $origA = [
            'id' => 'sel-a',
            'name' => 'ohc-alpha',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['spacing' => ['padding' => ['top' => '16px']], 'custom_css' => '/* keep */']],
            'children' => [['selector' => ':hover', 'properties' => ['opacity' => '0.8']]],
        ];
        $keepMiddle = [
            'id' => 'sel-user',
            'name' => 'site-brand',
            'type' => 'class',
            'collection' => 'Site',
            'properties' => ['breakpoint_base' => ['typography' => ['color' => '#000']]],
            'children' => [],
        ];
        $origB = [
            'id' => 'sel-b',
            'name' => 'ohc-beta',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['layout' => ['display' => 'grid']]],
            'children' => [],
        ];
        $origVar = [
            'id' => 'var-a',
            'cssVariableName' => 'ohc-gap',
            'type' => 'size',
            'value' => '24px',
            'collection' => 'Imported HTML',
        ];

        $this->runtime->designStore = [
            'selectors' => [$origA, $keepMiddle, $origB],
            'selectorCollections' => ['Imported HTML', 'Site'],
            'variables' => [$origVar],
            'variableCollections' => ['Imported HTML'],
        ];
        $this->journal->recordSelectorsInRegistry([
            'ohc-alpha' => ['id' => 'sel-a', 'hash' => ImportJournal::hashValue($origA), 'cssHash' => 'ch-a', 'createdByPostId' => 201],
            'ohc-beta' => ['id' => 'sel-b', 'hash' => ImportJournal::hashValue($origB), 'cssHash' => 'ch-b', 'createdByPostId' => 202],
        ]);
        $this->journal->recordVariablesInRegistry([
            'ohc-gap' => ['id' => 'var-a', 'hash' => ImportJournal::hashValue($origVar), 'createdByPostId' => 201],
        ]);

        $removed = $this->service->removeUnusedImportedSelectors(['sel-a', 'sel-b', 'var-a']);
        $this->assertTrue($removed['success']);
        $this->assertSame(3, $removed['removedCount']);
        $this->assertTrue($removed['canRestore']);

        // Snapshot stored in ohc_cleanup_snapshot with timestamp and current user ID.
        $snapshot = $this->journal->readCleanupSnapshot();
        $this->assertNotNull($snapshot);
        $this->assertSame(7, $snapshot['userId']);
        $this->assertGreaterThan(0, (int) $snapshot['timestamp']);
        $this->assertArrayHasKey(ImportJournal::CLEANUP_SNAPSHOT_OPTION_KEY, $GLOBALS['__wp_options']);

        // Store only has user selector left, registries are empty.
        $this->assertSame([$keepMiddle], $this->runtime->designStore['selectors']);
        $this->assertSame([], $this->runtime->designStore['variables']);
        $this->assertSame([], $this->journal->readSelectorRegistry());
        $this->assertSame([], $this->journal->readVariableRegistry());

        // Restore brings records back byte-identical at their exact original indices and clears snapshot.
        $restored = $this->service->restoreLastCleanup();
        $this->assertTrue($restored['success']);
        $this->assertSame(3, $restored['restoredCount']);
        $this->assertSame([$origA, $keepMiddle, $origB], $this->runtime->designStore['selectors']);
        $this->assertSame([$origVar], $this->runtime->designStore['variables']);
        $this->assertNull($this->journal->readCleanupSnapshot());

        // Registry entries are restored too.
        $restoredReg = $this->journal->readSelectorRegistry();
        $this->assertSame('ch-a', $restoredReg['ohc-alpha']['cssHash']);
        $this->assertSame(201, $restoredReg['ohc-alpha']['createdByPostId']);
        $this->assertArrayHasKey('ohc-gap', $this->journal->readVariableRegistry());

        // Second restore fails cleanly because snapshot was consumed.
        $secondRestore = $this->service->restoreLastCleanup();
        $this->assertFalse($secondRestore['success']);
        $this->assertSame('no_cleanup_snapshot', $secondRestore['errorCode']);
    }

    public function testDanglingRegistryEntryMissingFromStoreIsPrunedHarmlessly(): void
    {
        $this->runtime->designStore['selectors'] = [];
        $this->runtime->designStore['variables'] = [];

        $this->journal->recordSelectorsInRegistry([
            'ohc-already-deleted' => ['id' => 'sel-ghost', 'hash' => 'h-ghost', 'cssHash' => 'ch-ghost', 'createdByPostId' => 99],
        ]);
        $this->journal->recordVariablesInRegistry([
            'ohc-ghost-var' => ['id' => 'var-ghost', 'hash' => 'hv-ghost', 'createdByPostId' => 99],
        ]);

        $res = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($res['success']);
        $this->assertSame(0, $res['count']);
        $this->assertSame(2, $res['prunedRegistryCount']);
        $this->assertSame([], $this->journal->readSelectorRegistry());
        $this->assertSame([], $this->journal->readVariableRegistry());
    }

    public function testEnforcesRequiredCapabilityUnfilteredHtmlAndOxygenDesignCapability(): void
    {
        // 1. Missing required capability.
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'manage_options';
        $r1 = $this->service->findUnusedImportedSelectors();
        $this->assertFalse($r1['success']);
        $this->assertSame('capability_denied', $r1['errorCode']);

        // 2. Missing unfiltered_html.
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'unfiltered_html';
        $r2 = $this->service->removeUnusedImportedSelectors(['sel-1']);
        $this->assertFalse($r2['success']);
        $this->assertSame('capability_denied', $r2['errorCode']);

        // 3. Has filtered required capability + unfiltered_html, but lacks Oxygen design-store capability.
        add_filter('oxy_html_converter_required_capability', static fn (): string => 'edit_pages');
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap === 'edit_pages' || $cap === 'unfiltered_html';
        $this->runtime->canManageDesignStore = false;

        $r3 = $this->service->findUnusedImportedSelectors();
        $this->assertFalse($r3['success']);
        $this->assertSame('capability_denied', $r3['errorCode']);

        $r4 = $this->service->restoreLastCleanup();
        $this->assertFalse($r4['success']);
        $this->assertSame('capability_denied', $r4['errorCode']);
    }

    public function testRemoveUnusedImportedSelectorsDryRunPreviewsWithoutMutatingStoreOrRegistry(): void
    {
        $unusedSel = [
            'id' => 'sel-dry-1',
            'name' => 'ohc-dry-unused',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['typography' => ['color' => '#444']]],
            'children' => [],
        ];
        $unusedVar = [
            'id' => 'var-dry-1',
            'cssVariableName' => 'ohc-dry-var',
            'type' => 'color',
            'value' => '#555',
            'collection' => 'Imported HTML',
        ];
        $this->runtime->designStore['selectors'] = [$unusedSel];
        $this->runtime->designStore['variables'] = [$unusedVar];
        $this->journal->recordSelectorsInRegistry([
            'ohc-dry-unused' => ['id' => 'sel-dry-1', 'hash' => ImportJournal::hashValue($unusedSel), 'cssHash' => '', 'createdByPostId' => 11],
            'ohc-dangling' => ['id' => 'sel-missing', 'hash' => 'h-missing', 'cssHash' => '', 'createdByPostId' => 11],
        ]);
        $this->journal->recordVariablesInRegistry([
            'ohc-dry-var' => ['id' => 'var-dry-1', 'hash' => ImportJournal::hashValue($unusedVar), 'createdByPostId' => 11],
        ]);

        $preview = $this->service->removeUnusedImportedSelectors(
            ['sel-dry-1', 'var-dry-1', 'sel-not-found'],
            ['dryRun' => true]
        );

        $this->assertTrue($preview['success']);
        $this->assertTrue($preview['dryRun']);
        $this->assertSame(2, $preview['removedCount']);
        $this->assertSame(1, $preview['removedSelectors']);
        $this->assertSame(1, $preview['removedVariables']);
        $this->assertSame(['sel-not-found'], $preview['skippedIds']);
        $this->assertSame(1, $preview['skippedCount']);
        $this->assertFalse($preview['canRestore']);

        // Store, registries (including dangling entry), snapshot, and CSS caches remain untouched.
        $this->assertSame([$unusedSel], $this->runtime->designStore['selectors']);
        $this->assertSame([$unusedVar], $this->runtime->designStore['variables']);
        $this->assertArrayHasKey('ohc-dry-unused', $this->journal->readSelectorRegistry());
        $this->assertArrayHasKey('ohc-dangling', $this->journal->readSelectorRegistry());
        $this->assertArrayHasKey('ohc-dry-var', $this->journal->readVariableRegistry());
        $this->assertNull($this->journal->readCleanupSnapshot());
        $this->assertSame([], $this->runtime->regeneratedPostIds);
    }

    private function configureNamedSelectorImporter(string $className, string $selectorId): void
    {
        $this->runtime->htmlToPageHandler = static function (int $postId, string $html, array $args, FakeOxygenRuntime $rt) use ($className, $selectorId): array {
            $marker = '';
            if (preg_match('/\bdata-ohc-import="([^"]+)"/', $html, $m) === 1) {
                $marker = $m[1];
            }
            $rt->trees[$postId] = [
                'root' => [
                    'id' => 1,
                    'data' => ['type' => 'root', 'properties' => []],
                    'children' => [[
                        'id' => 100,
                        'data' => [
                            'type' => 'OxygenElements\\Container',
                            'properties' => [
                                'meta' => ['classes' => [$className]],
                                'settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => $marker]]]],
                            ],
                        ],
                        'children' => [],
                    ]],
                ],
                '_nextNodeId' => 101,
                'status' => 'exported',
            ];

            $exists = false;
            foreach ($rt->designStore['selectors'] as $sel) {
                if (($sel['name'] ?? '') === $className) {
                    $exists = true;
                    break;
                }
            }
            if (!$exists) {
                $col = is_string($args['collection'] ?? null) ? $args['collection'] : 'Imported HTML';
                $rt->designStore['selectors'][] = [
                    'id' => $selectorId,
                    'name' => $className,
                    'type' => 'class',
                    'collection' => $col,
                    'properties' => ['breakpoint_base' => ['layout' => ['display' => 'flex']]],
                    'children' => [],
                ];
                if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                    $rt->designStore['selectorCollections'][] = $col;
                }
            }

            return [
                'success' => true,
                'inserted_element_ids' => [100],
                'created_selectors' => $exists ? 0 : 1,
                'created_variables' => 0,
                'created_blocks' => [],
                'warnings' => [],
            ];
        };
    }
}
