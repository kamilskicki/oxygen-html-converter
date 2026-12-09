<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\ImportJournal;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/stubs.php';

final class ImportJournalTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
    }

    public function testSavesAndReadsInlineSnapshotWithEscapedCharactersIntact(): void
    {
        $journal = new ImportJournal();

        $record = [
            'insertedElementIds' => [100, 101],
            'cssCodeElementId' => 102,
            'createdByImport' => false,
            'snapshot' => [
                'tree' => [
                    'root' => [
                        'id' => 1,
                        'data' => ['type' => 'root', 'properties' => []],
                        'children' => [],
                    ],
                    '_nextNodeId' => 100,
                ],
                'designStore' => [
                    'selectors' => [[
                        'id' => 'sel-1',
                        'name' => 'md\\:flex',
                        'type' => 'class',
                        'collection' => 'Imported HTML',
                    ]],
                    'selectorCollections' => ['Imported HTML'],
                    'variables' => [],
                    'variableCollections' => [],
                ],
            ],
        ];

        $journal->save(42, $record);

        $this->assertArrayHasKey(ImportJournal::META_KEY, $GLOBALS['__wp_post_meta'][42]);
        $this->assertArrayNotHasKey(ImportJournal::snapshotOptionKey(42), $GLOBALS['__wp_options']);

        $loaded = $journal->read(42);
        $this->assertNotNull($loaded);
        $this->assertSame(1, $loaded['version']);
        $this->assertSame(42, $loaded['postId']);
        $this->assertSame([100, 101], $loaded['insertedElementIds']);
        $this->assertSame(102, $loaded['cssCodeElementId']);
        $this->assertSame('md\\:flex', $loaded['snapshot']['designStore']['selectors'][0]['name']);
        $this->assertFalse($loaded['snapshot']['designStoreMissing']);
        $this->assertSame([100, 101, 102], $journal->previousInsertedElementIds(42));
    }

    public function testOffloadsOversizedDesignStoreToDedicatedNonAutoloadedOption(): void
    {
        $journal = new ImportJournal(inlineSnapshotCapBytes: 64);

        $largeStore = [
            'selectors' => [[
                'id' => 'sel-large',
                'name' => 'ohc-huge',
                'payload' => str_repeat('x', 200),
            ]],
            'selectorCollections' => ['Imported HTML'],
            'variables' => [],
            'variableCollections' => [],
        ];

        $journal->save(77, [
            'insertedElementIds' => [100],
            'snapshot' => [
                'tree' => null,
                'designStore' => $largeStore,
            ],
        ]);

        $optionKey = ImportJournal::snapshotOptionKey(77);
        $this->assertArrayHasKey($optionKey, $GLOBALS['__wp_options']);

        $rawMeta = json_decode(stripslashes((string) $GLOBALS['__wp_post_meta'][77][ImportJournal::META_KEY]), true);
        $this->assertNull($rawMeta['snapshot']['designStore']);
        $this->assertSame($optionKey, $rawMeta['snapshot']['designStoreOption']);

        $loaded = $journal->read(77);
        $this->assertNotNull($loaded);
        $this->assertFalse($loaded['snapshot']['designStoreMissing']);
        $this->assertSame($largeStore, $loaded['snapshot']['designStore']);

        // Saving a smaller snapshot later cleans up the offloaded option.
        $smallStore = [
            'selectors' => [],
            'selectorCollections' => [],
            'variables' => [],
            'variableCollections' => [],
        ];
        $journal = new ImportJournal(inlineSnapshotCapBytes: 4096);
        $journal->save(77, [
            'insertedElementIds' => [101],
            'snapshot' => [
                'tree' => null,
                'designStore' => $smallStore,
            ],
        ]);
        $this->assertArrayNotHasKey($optionKey, $GLOBALS['__wp_options']);
    }

    public function testFlagsMissingOffloadedDesignStoreInsteadOfReturningEmptyStore(): void
    {
        $journal = new ImportJournal(inlineSnapshotCapBytes: 32);
        $journal->save(88, [
            'insertedElementIds' => [100],
            'snapshot' => [
                'tree' => null,
                'designStore' => [
                    'selectors' => [['id' => 's1', 'name' => str_repeat('a', 100)]],
                    'selectorCollections' => ['Default'],
                    'variables' => [],
                    'variableCollections' => [],
                ],
            ],
        ]);

        unset($GLOBALS['__wp_options'][ImportJournal::snapshotOptionKey(88)]);

        $loaded = $journal->read(88);
        $this->assertNotNull($loaded);
        $this->assertTrue($loaded['snapshot']['designStoreMissing']);
        $this->assertNull($loaded['snapshot']['designStore']);
    }

    public function testDeleteRemovesPostMetaAndOffloadedOption(): void
    {
        $journal = new ImportJournal(inlineSnapshotCapBytes: 16);
        $journal->save(99, [
            'insertedElementIds' => [100],
            'snapshot' => [
                'tree' => null,
                'designStore' => [
                    'selectors' => [['id' => 's1', 'name' => str_repeat('z', 64)]],
                    'selectorCollections' => [],
                    'variables' => [],
                    'variableCollections' => [],
                ],
            ],
        ]);

        $journal->delete(99);

        $this->assertNull($journal->read(99));
        $this->assertArrayNotHasKey(ImportJournal::snapshotOptionKey(99), $GLOBALS['__wp_options']);
    }
}
