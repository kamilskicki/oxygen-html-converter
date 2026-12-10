<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Import\PlacementTransitionPlanner;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use OxyHtmlConverter\Plugin;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/stubs.php';

/**
 * Unit tests for the pure local <-> shared placement transition planner and end-to-end
 * transition hook emission (`ohc_style_placement_transitions`).
 */
final class PlacementTransitionPlannerTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        remove_all_filters();
        Plugin::resetInstance();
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
        Plugin::resetInstance();
        remove_all_filters();
        parent::tearDown();
    }

    public function testPurePlacementForRefCountContract(): void
    {
        $this->assertSame(PlacementTransitionPlanner::PLACEMENT_REMOVED, PlacementTransitionPlanner::placementForRefCount(0, 0));
        $this->assertSame(PlacementTransitionPlanner::PLACEMENT_STASHED, PlacementTransitionPlanner::placementForRefCount(0, 1));
        $this->assertSame(PlacementTransitionPlanner::PLACEMENT_LOCAL, PlacementTransitionPlanner::placementForRefCount(1, 0));
        $this->assertSame(PlacementTransitionPlanner::PLACEMENT_LOCAL, PlacementTransitionPlanner::placementForRefCount(1, 2));
        $this->assertSame(PlacementTransitionPlanner::PLACEMENT_SHARED, PlacementTransitionPlanner::placementForRefCount(2, 0));
        $this->assertSame(PlacementTransitionPlanner::PLACEMENT_SHARED, PlacementTransitionPlanner::placementForRefCount(5, 1));
    }

    public function testPlansCrashSafePromotionDemotionStashRemovalAndHumanProtection(): void
    {
        $plan = PlacementTransitionPlanner::planTransitions([
            'ohc-promote' => [
                'id' => 'sel-1',
                'name' => 'ohc-promote',
                'cssHash' => 'ch-1',
                'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                'humanEdited' => false,
                'beforePosts' => [10],
                'afterPosts' => [10, 20],
            ],
            'ohc-demote' => [
                'id' => 'sel-2',
                'name' => 'ohc-demote',
                'cssHash' => 'ch-2',
                'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                'humanEdited' => false,
                'beforePosts' => [10, 20],
                'afterPosts' => [20],
            ],
            'ohc-human-edited-no-demote' => [
                'id' => 'sel-3',
                'name' => 'ohc-human-edited-no-demote',
                'cssHash' => 'ch-3',
                'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                'humanEdited' => true,
                'beforePosts' => [10, 20],
                'afterPosts' => [20],
            ],
            'ohc-human-created-no-remove' => [
                'id' => 'sel-4',
                'name' => 'site-btn',
                'origin' => PlacementTransitionPlanner::ORIGIN_HUMAN,
                'humanEdited' => false,
                'beforePosts' => [10],
                'afterPosts' => [],
            ],
            'ohc-stash' => [
                'id' => 'sel-5',
                'name' => 'ohc-stash',
                'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                'humanEdited' => false,
                'beforePosts' => [10],
                'afterPosts' => [],
                'afterTrashedPosts' => [10],
            ],
            'ohc-remove' => [
                'id' => 'sel-6',
                'name' => 'ohc-remove',
                'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                'humanEdited' => false,
                'beforePosts' => [10],
                'afterPosts' => [],
                'hasRevisions' => true,
            ],
        ]);

        // Promotion: local -> shared must upsert global BEFORE removing local rule!
        $this->assertCount(1, $plan['promotions']);
        $promo = $plan['promotions'][0];
        $this->assertSame('promote_local_to_shared', $promo['transition']);
        $this->assertSame(10, $promo['solePreviousPostId']);
        $this->assertSame(
            ['upsert_global_record', 'attach_global_ref', 'remove_local_rule', 'regenerate_css'],
            array_column($promo['rewrites'], 'op')
        );

        // Demotion: shared -> local must write local rule BEFORE deleting global record!
        $this->assertCount(1, $plan['demotions']);
        $demo = $plan['demotions'][0];
        $this->assertSame('demote_shared_to_local', $demo['transition']);
        $this->assertSame(20, $demo['soleRemainingPostId']);
        $this->assertSame(
            ['write_local_rule', 'detach_global_ref', 'delete_global_record', 'regenerate_css'],
            array_column($demo['rewrites'], 'op')
        );

        // Human-created & human-edited selectors are NEVER demoted or removed!
        $this->assertCount(2, $plan['protectedHuman']);
        $protectedNames = array_column($plan['protectedHuman'], 'name');
        $this->assertContains('ohc-human-edited-no-demote', $protectedNames);
        $this->assertContains('site-btn', $protectedNames);

        // Stash & removal plans.
        $this->assertCount(1, $plan['stashes']);
        $this->assertSame('stash_on_trash', $plan['stashes'][0]['transition']);
        $this->assertCount(1, $plan['removals']);
        $this->assertSame('remove', $plan['removals'][0]['transition']);
        $this->assertSame(
            ['archive_for_revisions', 'remove_local_rule', 'delete_global_record', 'delete_registry_entry', 'regenerate_css'],
            array_column($plan['removals'][0]['rewrites'], 'op')
        );
    }

    public function testEmitsLivePromotionAndDemotionTransitionsAcrossTwoPages(): void
    {
        $rt = new FakeOxygenRuntime();
        $rt->htmlToPageHandler = static function (int $postId, string $html, array $args, FakeOxygenRuntime $rt): array {
            $marker = '';
            if (preg_match('/\bdata-ohc-import="([^"]+)"/', $html, $m) === 1) {
                $marker = $m[1];
            }
            $exists = false;
            foreach ($rt->designStore['selectors'] as $s) {
                if (($s['name'] ?? '') === 'ohc-card') {
                    $exists = true;
                    break;
                }
            }
            if (!$exists) {
                $rt->designStore['selectors'][] = [
                    'id' => 'sel-card',
                    'name' => 'ohc-card',
                    'type' => 'class',
                    'collection' => 'Imported HTML',
                    'properties' => ['breakpoint_base' => ['layout' => ['display' => 'flex']]],
                    'children' => [],
                ];
                $rt->designStore['selectorCollections'][] = 'Imported HTML';
            }
            $rt->trees[$postId] = [
                'root' => [
                    'id' => 1,
                    'data' => ['type' => 'root', 'properties' => []],
                    'children' => [[
                        'id' => 10,
                        'data' => [
                            'type' => 'OxygenElements\\Container',
                            'properties' => [
                                'meta' => ['classes' => ['sel-card']],
                                'settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => $marker]]]],
                            ],
                        ],
                        'children' => [],
                    ]],
                ],
                '_nextNodeId' => 11,
                'status' => 'exported',
            ];
            return ['success' => true, 'inserted_element_ids' => [10], 'created_selectors' => $exists ? 0 : 1, 'created_variables' => 0, 'created_blocks' => [], 'warnings' => []];
        };

        $journal = new ImportJournal();
        $service = new ImportService($rt, new DialectSanitizer(), $journal);
        new Plugin($rt, $journal, $service, new LegacyStyleEmitter(static fn (): int => 0));

        $observed = [];
        add_action('ohc_style_placement_transitions', static function (array $plan, int $postId, string $mode) use (&$observed): void {
            $observed[] = ['postId' => $postId, 'mode' => $mode, 'plan' => $plan];
        }, 10, 3);

        // 1. Page 1 imports ohc-card -> local (1 post).
        $p1 = (int) $service->import(
            new DialectPayload('<div class="ohc-card">A</div>', '.ohc-card { display: flex; }'),
            ImportTarget::createDraft('Page 1', 'page')
        )->postId;

        // 2. Page 2 reuses ohc-card -> PROMOTION local -> shared!
        $p2 = (int) $service->import(
            new DialectPayload('<div class="ohc-card">B</div>', '.ohc-card { display: flex; }'),
            ImportTarget::createDraft('Page 2', 'page')
        )->postId;

        $this->assertCount(1, $observed[1]['plan']['selectors']['promotions']);
        $this->assertSame('promote_local_to_shared', $observed[1]['plan']['selectors']['promotions'][0]['transition']);
        $this->assertSame($p1, $observed[1]['plan']['selectors']['promotions'][0]['solePreviousPostId']);

        // 3. Page 1 permanently deleted -> DEMOTION shared -> local (sole remaining = Page 2)!
        do_action('before_delete_post', $p1);
        wp_delete_post($p1, true);
        unset($rt->trees[$p1]);

        $this->assertCount(1, $observed[2]['plan']['selectors']['demotions']);
        $this->assertSame('demote_shared_to_local', $observed[2]['plan']['selectors']['demotions'][0]['transition']);
        $this->assertSame($p2, $observed[2]['plan']['selectors']['demotions'][0]['soleRemainingPostId']);
    }
}
