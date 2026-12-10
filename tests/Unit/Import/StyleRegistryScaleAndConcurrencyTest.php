<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Import\PlacementTransitionPlanner;
use OxyHtmlConverter\Import\StyleRegistryStore;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/stubs.php';

/**
 * Tests for uncapped 100,000-entry O(delta) scaling, optimistic CAS concurrency,
 * legacy registry migration, and dry-run manual safety tool.
 */
final class StyleRegistryScaleAndConcurrencyTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        remove_all_filters();
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_options_autoload'] = [];
        $GLOBALS['__wp_transients'] = [];
        $GLOBALS['__wp_current_user_id'] = 1;
        $GLOBALS['__wp_next_post_id'] = 100;
        $GLOBALS['__wp_post_type_objects'] = [];
    }

    protected function tearDown(): void
    {
        remove_all_filters();
        parent::tearDown();
    }

    public function testScalesTo100000EntriesWithODeltaShardCostAndZeroEviction(): void
    {
        $store = new StyleRegistryStore();
        $journal = new ImportJournal(registryStore: $store);
        $this->assertTrue($journal->isUncapped());
        $this->assertSame(0, $journal->maxRegistryEntries());

        // Populate 100,000 entries across the 4,096 shards in bounded chunks so peak PHP memory stays low.
        $shardsSeen = [];
        for ($chunk = 0; $chunk < 10; $chunk++) {
            $batch = [];
            $start = $chunk * 10000;
            $end = $start + 10000;
            for ($i = $start; $i < $end; $i++) {
                $name = 'ohc-scale-' . $i;
                $opt = StyleRegistryStore::shardOptionName(StyleRegistryStore::KIND_SELECTOR, StyleRegistryStore::shardForKey($name));
                $batch[$opt][$name] = [
                    'id' => 'sel-' . $i,
                    'name' => $name,
                    'hash' => 'h-' . $i,
                    'cssHash' => 'ch-' . $i,
                    'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                    'posts' => [($i % 500) + 1],
                    'trashedPosts' => [],
                    'placement' => PlacementTransitionPlanner::PLACEMENT_LOCAL,
                ];
            }
            foreach ($batch as $opt => $entries) {
                $shardsSeen[$opt] = true;
                $existing = isset($GLOBALS['__wp_options'][$opt])
                    ? json_decode((string) $GLOBALS['__wp_options'][$opt], true)
                    : ['v' => 1, 'entries' => []];
                $merged = array_merge(is_array($existing['entries'] ?? null) ? $existing['entries'] : [], $entries);
                $GLOBALS['__wp_options'][$opt] = wp_json_encode(['v' => 1, 'entries' => $merged]);
                $GLOBALS['__wp_options_autoload'][$opt] = false;
            }
            unset($batch);
        }
        $this->assertLessThanOrEqual(4096, count($shardsSeen));

        // Now mutate ONLY 10 entries out of 100,000 and verify cost is strictly O(delta)!
        $deltaKeys = [];
        for ($k = 0; $k < 10; $k++) {
            $deltaKeys[] = 'ohc-scale-' . ($k * 9973);
        }

        $t0 = hrtime(true);
        $res = $store->mutateEntries(StyleRegistryStore::KIND_SELECTOR, $deltaKeys, static function (array &$entries, array $keys): void {
            foreach ($keys as $k) {
                $entries[$k]['posts'][] = 9999;
            }
        });
        $elapsedMs = (hrtime(true) - $t0) / 1_000_000.0;

        $this->assertLessThanOrEqual(10, $res['shardsTouched'], 'Delta mutation of 10 keys must touch at most 10 shards out of 4,096');
        $this->assertLessThan(500.0, $elapsedMs, 'Delta mutation of 10 keys in a 100,000-entry store must stay O(delta) fast');

        // Verify all 10 mutated entries promoted to shared (2 active posts) and zero entries were evicted!
        $readBack = $store->getEntries(StyleRegistryStore::KIND_SELECTOR, $deltaKeys);
        $this->assertCount(10, $readBack);
        foreach ($deltaKeys as $k) {
            $this->assertSame(PlacementTransitionPlanner::PLACEMENT_SHARED, $readBack[$k]['placement']);
            $this->assertContains(9999, $readBack[$k]['posts']);
        }

        // Verify oldest entry #0 was NOT evicted (5,000 cap is completely gone!).
        $first = $store->getEntries(StyleRegistryStore::KIND_SELECTOR, ['ohc-scale-0', 'ohc-scale-99999']);
        $this->assertArrayHasKey('ohc-scale-0', $first);
        $this->assertArrayHasKey('ohc-scale-99999', $first);
    }

    public function testOptimisticCasRetriesAndPreservesCountsUnderConcurrentWrites(): void
    {
        $storeA = new StyleRegistryStore();
        $storeB = new StyleRegistryStore();

        // Seed selector owned by Post 10.
        $storeA->mutateEntries(StyleRegistryStore::KIND_SELECTOR, ['ohc-race'], static function (array &$entries): void {
            $entries['ohc-race'] = [
                'id' => 'sel-race',
                'name' => 'ohc-race',
                'hash' => 'h-race',
                'cssHash' => 'ch-race',
                'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                'posts' => [10],
                'trashedPosts' => [],
            ];
        });

        // Simulate concurrent Import B committing Post 20 to the exact same shard right BEFORE
        // Import A tries to commit Post 30!
        $injected = false;
        $storeA->onBeforeCasWrite = static function (string $optName, int $attempt) use (&$injected, $storeB): void {
            unset($optName);
            if ($injected || $attempt !== 0) {
                return;
            }
            $injected = true;
            $storeB->mutateEntries(StyleRegistryStore::KIND_SELECTOR, ['ohc-race'], static function (array &$entries): void {
                $entries['ohc-race']['posts'][] = 20;
            });
        };

        $resA = $storeA->mutateEntries(StyleRegistryStore::KIND_SELECTOR, ['ohc-race'], static function (array &$entries): void {
            $entries['ohc-race']['posts'][] = 30;
        });

        $this->assertGreaterThanOrEqual(1, $resA['casRetries'], 'CAS must detect concurrent shard write and retry');
        $final = $storeA->getEntries(StyleRegistryStore::KIND_SELECTOR, ['ohc-race']);
        $this->assertSame([10, 20, 30], $final['ohc-race']['posts'], 'Both concurrent imports must be preserved without corrupting counts');
        $this->assertSame(PlacementTransitionPlanner::PLACEMENT_SHARED, $final['ohc-race']['placement']);

        // Now test concurrent removals racing on the same shard: A removes 10 & 30 while B removes 20.
        $injectedDrop = false;
        $storeA->onBeforeCasWrite = static function (string $optName, int $attempt) use (&$injectedDrop, $storeB): void {
            unset($optName);
            if ($injectedDrop || $attempt !== 0) {
                return;
            }
            $injectedDrop = true;
            $storeB->mutateEntries(StyleRegistryStore::KIND_SELECTOR, ['ohc-race'], static function (array &$entries): void {
                $entries['ohc-race']['posts'] = array_values(array_filter(
                    $entries['ohc-race']['posts'],
                    static fn (int $p): bool => $p !== 20
                ));
            });
        };

        $resDrop = $storeA->mutateEntries(StyleRegistryStore::KIND_SELECTOR, ['ohc-race'], static function (array &$entries): void {
            $entries['ohc-race']['posts'] = array_values(array_filter(
                $entries['ohc-race']['posts'],
                static fn (int $p): bool => $p !== 10 && $p !== 30
            ));
        });

        $this->assertGreaterThanOrEqual(1, $resDrop['casRetries']);
        $afterDrop = $storeA->getEntries(StyleRegistryStore::KIND_SELECTOR, ['ohc-race']);
        $this->assertSame([], $afterDrop['ohc-race']['posts']);
        $this->assertSame(PlacementTransitionPlanner::PLACEMENT_REMOVED, $afterDrop['ohc-race']['placement']);
    }

    public function testMigratesLegacySingleOptionRegistryLosslesslyIntoShards(): void
    {
        $GLOBALS['__wp_options'][ImportJournal::SELECTOR_REGISTRY_OPTION_KEY] = wp_json_encode([
            'ohc-legacy-a' => ['id' => 'sel-la', 'hash' => 'hla', 'cssHash' => 'chla', 'createdByPostId' => 5],
            'ohc-legacy-b' => ['id' => 'sel-lb', 'hash' => 'hlb', 'cssHash' => 'chlb', 'createdByPostId' => 6],
        ]);
        $GLOBALS['__wp_options_autoload'][ImportJournal::SELECTOR_REGISTRY_OPTION_KEY] = true;

        $journal = new ImportJournal();
        $entries = $journal->readSelectorRegistryEntries(['ohc-legacy-a', 'ohc-legacy-b']);

        $this->assertCount(2, $entries);
        $this->assertSame('sel-la', $entries['ohc-legacy-a']['id']);
        $this->assertSame('sel-lb', $entries['ohc-legacy-b']['id']);
        $this->assertArrayNotHasKey(ImportJournal::SELECTOR_REGISTRY_OPTION_KEY, $GLOBALS['__wp_options']);
        foreach (['ohc-legacy-a', 'ohc-legacy-b'] as $migratedName) {
            $opt = StyleRegistryStore::shardOptionName(StyleRegistryStore::KIND_SELECTOR, StyleRegistryStore::shardForKey($migratedName));
            $this->assertFalse($GLOBALS['__wp_options_autoload'][$opt] ?? null, 'Migrated shard must be non-autoloaded');
        }
    }

    public function testManualUnusedClassToolSupportsDryRunWithoutMutatingStore(): void
    {
        $rt = new FakeOxygenRuntime();
        $journal = new ImportJournal();
        $service = new ImportService($rt, new DialectSanitizer(), $journal);

        $rt->designStore['selectors'] = [[
            'id' => 'sel-unused-1',
            'name' => 'ohc-unused-1',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['typography' => ['color' => 'red']]],
            'children' => [],
        ]];
        $journal->recordSelectorsInRegistry([
            'ohc-unused-1' => [
                'id' => 'sel-unused-1',
                'hash' => ImportJournal::hashValue($rt->designStore['selectors'][0]),
                'cssHash' => 'ch1',
                'createdByPostId' => 777,
            ],
        ]);

        $scan = $service->findUnusedImportedSelectors();
        $this->assertTrue($scan['success']);
        $this->assertTrue($scan['dryRun']);
        $this->assertSame(1, $scan['count']);

        $dryRemove = $service->removeUnusedImportedSelectors(['sel-unused-1', 'sel-missing'], ['dryRun' => true]);
        $this->assertTrue($dryRemove['success']);
        $this->assertTrue($dryRemove['dryRun']);
        $this->assertSame(1, $dryRemove['removedCount']);
        $this->assertSame(['sel-missing'], $dryRemove['skippedIds']);
        // Store and registry MUST remain untouched during dry run!
        $this->assertCount(1, $rt->designStore['selectors']);
        $this->assertNull($journal->readCleanupSnapshot());
        $this->assertArrayHasKey('ohc-unused-1', $journal->readSelectorRegistry());

        // Real removal still works cleanly afterwards.
        $realRemove = $service->removeUnusedImportedSelectors(['sel-unused-1']);
        $this->assertTrue($realRemove['success']);
        $this->assertSame(1, $realRemove['removedCount']);
        $this->assertSame([], $rt->designStore['selectors']);
    }
}
