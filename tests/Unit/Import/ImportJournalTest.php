<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use PHPUnit\Framework\TestCase;
use RuntimeException;

require_once __DIR__ . '/stubs.php';

final class ImportJournalTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        remove_all_filters();
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
    }

    public function testPendingAndCompletedDiffJournalLifecycle(): void
    {
        $journal = new ImportJournal();

        // Write pending entry before calling vendor.
        $journal->savePending(42, 'abc123def456', null, true, null);

        $pendingRecord = $journal->read(42);
        $this->assertNotNull($pendingRecord);
        $this->assertSame(ImportJournal::SCHEMA_VERSION, $pendingRecord['version']);
        $this->assertSame(ImportJournal::STATUS_PENDING, $pendingRecord['status']);
        $this->assertSame('abc123def456', $pendingRecord['importId']);

        $pendingMap = $journal->readPendingEntries();
        $this->assertArrayHasKey(42, $pendingMap);
        $this->assertSame('abc123def456', $pendingMap[42]['importId']);

        // Also seed a legacy snapshot option to verify completion cleans it up.
        $GLOBALS['__wp_options'][ImportJournal::legacySnapshotOptionKey(42)] = '{"selectors":[]}';

        // Finalise completed diff journal with escaped class names intact.
        $journal->saveCompleted(42, [
            'importId' => 'abc123def456',
            'createdByImport' => false,
            'hadTreeBefore' => true,
            'cssCodeElementId' => 102,
            'subtreeHash' => 'hash-subtree',
            'parentId' => 10,
            'position' => 1,
            'createdSelectors' => [
                ['id' => 'sel-1', 'name' => 'md\\:flex', 'hash' => 'h1', 'cssHash' => 'ch1'],
            ],
            'usedSelectors' => [
                ['id' => 'sel-1', 'name' => 'md\\:flex'],
                ['id' => 'sel-shared', 'name' => 'ohc-shared'],
            ],
            'overwrittenSelectors' => [
                ['id' => 'sel-old', 'name' => 'btn', 'previous' => ['id' => 'sel-old', 'name' => 'btn'], 'afterHash' => 'h2'],
            ],
            'createdSelectorCollections' => ['Imported HTML'],
            'createdVariables' => [
                ['id' => 'var-1', 'name' => 'accent', 'hash' => 'hv1'],
            ],
            'usedVariables' => [
                ['id' => 'var-1', 'name' => 'accent'],
            ],
            'createdVariableCollections' => ['Imported HTML'],
        ]);

        $loaded = $journal->read(42);
        $this->assertNotNull($loaded);
        $this->assertSame(ImportJournal::STATUS_COMPLETED, $loaded['status']);
        $this->assertSame('abc123def456', $loaded['importId']);
        $this->assertSame('hash-subtree', $loaded['subtreeHash']);
        $this->assertSame(10, $loaded['parentId']);
        $this->assertSame(1, $loaded['position']);
        $this->assertSame('md\\:flex', $loaded['createdSelectors'][0]['name']);
        $this->assertSame('ch1', $loaded['createdSelectors'][0]['cssHash']);
        $this->assertCount(2, $loaded['usedSelectors']);
        $this->assertSame('ohc-shared', $loaded['usedSelectors'][1]['name']);
        $this->assertCount(1, $loaded['usedVariables']);
        $this->assertSame('btn', $loaded['overwrittenSelectors'][0]['name']);
        $this->assertSame([], $journal->readPendingEntries());
        $this->assertArrayHasKey(42, $journal->readAllCompleted());
        $this->assertArrayNotHasKey(ImportJournal::PENDING_OPTION_KEY, $GLOBALS['__wp_options']);
        $this->assertArrayNotHasKey(ImportJournal::legacySnapshotOptionKey(42), $GLOBALS['__wp_options']);
    }

    public function testHashValueIsCanonicalAcrossKeyOrders(): void
    {
        $a = ['b' => 2, 'a' => ['y' => 1, 'x' => 2], 'list' => [1, 2, 3]];
        $b = ['a' => ['x' => 2, 'y' => 1], 'list' => [1, 2, 3], 'b' => 2];
        $c = ['a' => ['x' => 2, 'y' => 1], 'list' => [3, 2, 1], 'b' => 2];

        $this->assertSame(ImportJournal::hashValue($a), ImportJournal::hashValue($b));
        $this->assertNotSame(ImportJournal::hashValue($a), ImportJournal::hashValue($c));
    }

    public function testEnforcesMaxJournalBytesCap(): void
    {
        $journal = new ImportJournal(maxJournalBytes: 128);

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('exceeds maximum size');

        $journal->saveCompleted(55, [
            'importId' => 'abc123def456',
            'overwrittenSelectors' => [[
                'id' => 's1',
                'name' => 'huge',
                'previous' => ['id' => 's1', 'blob' => str_repeat('x', 300)],
                'afterHash' => 'h1',
            ]],
        ]);
    }

    public function testBeforeDeletePostHookCleansUpMetaPendingOptionAndLegacySnapshot(): void
    {
        ImportService::registerHooks();

        $journal = new ImportJournal();
        $journal->savePending(99, 'deadbeef1234', 99, false);
        $GLOBALS['__wp_options'][ImportJournal::legacySnapshotOptionKey(99)] = '{"legacy":true}';

        $this->assertNotNull($journal->read(99));
        $this->assertArrayHasKey(99, $journal->readPendingEntries());
        $this->assertArrayHasKey(ImportJournal::legacySnapshotOptionKey(99), $GLOBALS['__wp_options']);

        do_action('before_delete_post', 99);

        $this->assertNull($journal->read(99));
        $this->assertArrayNotHasKey(99, $journal->readPendingEntries());
        $this->assertArrayNotHasKey(ImportJournal::PENDING_OPTION_KEY, $GLOBALS['__wp_options']);
        $this->assertArrayNotHasKey(ImportJournal::legacySnapshotOptionKey(99), $GLOBALS['__wp_options']);
    }

    public function testRegistriesRemainUncappedPruneMissingIdsAndMigrateAutoloadToFalse(): void
    {
        $GLOBALS['__wp_options_autoload'] = [];
        $journal = new ImportJournal();

        // Simulate legacy autoload=true rows in wp_options before read/write.
        $GLOBALS['__wp_options'][ImportJournal::SELECTOR_REGISTRY_OPTION_KEY] = wp_json_encode([
            'ohc-legacy' => ['id' => 'sel-0', 'hash' => 'h0', 'cssHash' => 'ch0'],
        ]);
        $GLOBALS['__wp_options_autoload'][ImportJournal::SELECTOR_REGISTRY_OPTION_KEY] = true;

        $GLOBALS['__wp_options'][ImportJournal::VARIABLE_REGISTRY_OPTION_KEY] = wp_json_encode([
            'ohc-var-legacy' => ['id' => 'var-0', 'hash' => 'hv0'],
        ]);
        $GLOBALS['__wp_options_autoload'][ImportJournal::VARIABLE_REGISTRY_OPTION_KEY] = true;

        // Reading migrates existing autoload=true rows to autoload=false.
        $this->assertArrayHasKey('ohc-legacy', $journal->readSelectorRegistry());
        $this->assertFalse($GLOBALS['__wp_options_autoload'][ImportJournal::SELECTOR_REGISTRY_OPTION_KEY]);
        $this->assertArrayHasKey('ohc-var-legacy', $journal->readVariableRegistry());
        $this->assertFalse($GLOBALS['__wp_options_autoload'][ImportJournal::VARIABLE_REGISTRY_OPTION_KEY]);

        // Recording additional entries keeps all entries without eviction and stays non-autoloaded.
        $journal->recordSelectorsInRegistry([
            'ohc-1' => ['id' => 'sel-1', 'hash' => 'h1', 'cssHash' => 'ch1'],
            'ohc-2' => ['id' => 'sel-2', 'hash' => 'h2', 'cssHash' => 'ch2'],
            'ohc-3' => ['id' => 'sel-3', 'hash' => 'h3', 'cssHash' => 'ch3'],
        ]);
        $selReg = $journal->readSelectorRegistry();
        $this->assertSame(['ohc-legacy', 'ohc-1', 'ohc-2', 'ohc-3'], array_keys($selReg));
        $this->assertFalse($GLOBALS['__wp_options_autoload'][ImportJournal::SELECTOR_REGISTRY_OPTION_KEY]);

        $journal->recordVariablesInRegistry([
            'ohc-v1' => ['id' => 'var-1', 'hash' => 'hv1'],
            'ohc-v2' => ['id' => 'var-2', 'hash' => 'hv2'],
            'ohc-v3' => ['id' => 'var-3', 'hash' => 'hv3'],
        ]);
        $varReg = $journal->readVariableRegistry();
        $this->assertSame(['ohc-var-legacy', 'ohc-v1', 'ohc-v2', 'ohc-v3'], array_keys($varReg));
        $this->assertFalse($GLOBALS['__wp_options_autoload'][ImportJournal::VARIABLE_REGISTRY_OPTION_KEY]);

        // Pruning drops any entry whose ID is absent from Oxygen's design store.
        $this->assertSame(3, $journal->pruneSelectorsMissingIds(['sel-2' => true]));
        $this->assertSame(['ohc-2'], array_keys($journal->readSelectorRegistry()));
        $this->assertSame(3, $journal->pruneVariablesMissingIds(['var-3' => true]));
        $this->assertSame(['ohc-v3'], array_keys($journal->readVariableRegistry()));
    }

    public function testRegistriesRoundTrip20000EntriesWithoutEviction(): void
    {
        $GLOBALS['__wp_options_autoload'] = [];
        $journal = new ImportJournal();

        $selEntries = [];
        $varEntries = [];
        for ($i = 1; $i <= 20000; $i++) {
            $selEntries['ohc-sel-' . $i] = [
                'id' => 'sid-' . $i,
                'hash' => 'h' . $i,
                'cssHash' => 'c' . $i,
                'createdByPostId' => ($i % 50) + 1,
            ];
            $varEntries['ohc-var-' . $i] = [
                'id' => 'vid-' . $i,
                'hash' => 'vh' . $i,
                'createdByPostId' => ($i % 50) + 1,
            ];
        }

        $journal->recordSelectorsInRegistry($selEntries);
        $journal->recordVariablesInRegistry($varEntries);

        $loadedSel = $journal->readSelectorRegistry();
        $loadedVar = $journal->readVariableRegistry();

        $this->assertCount(20000, $loadedSel);
        $this->assertCount(20000, $loadedVar);
        $this->assertSame('sid-1', $loadedSel['ohc-sel-1']['id']);
        $this->assertSame('sid-20000', $loadedSel['ohc-sel-20000']['id']);
        $this->assertSame('vid-1', $loadedVar['ohc-var-1']['id']);
        $this->assertSame('vid-20000', $loadedVar['ohc-var-20000']['id']);
        $this->assertFalse($GLOBALS['__wp_options_autoload'][ImportJournal::SELECTOR_REGISTRY_OPTION_KEY]);
        $this->assertFalse($GLOBALS['__wp_options_autoload'][ImportJournal::VARIABLE_REGISTRY_OPTION_KEY]);
    }
}
