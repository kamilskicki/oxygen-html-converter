<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Abilities;

use OxyHtmlConverter\Abilities\ImportAbilities;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Tests\Unit\Import\FakeOxygenRuntime;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;
use WP_Error;

require_once dirname(__DIR__) . '/Import/stubs.php';

final class ImportAbilitiesTest extends TestCase
{
    private FakeOxygenRuntime $runtime;
    private ImportJournal $journal;
    private ImportService $service;
    private ImportAbilities $abilities;

    protected function setUp(): void
    {
        parent::setUp();

        remove_all_filters();
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_next_post_id'] = 70;
        $GLOBALS['__wp_registered_ability_categories'] = [];
        $GLOBALS['__wp_registered_abilities'] = [];

        $this->runtime = new FakeOxygenRuntime();
        $this->journal = new ImportJournal();
        $this->service = new ImportService($this->runtime, new DialectSanitizer(), $this->journal);
        $this->abilities = new ImportAbilities($this->runtime, $this->service);
    }

    protected function tearDown(): void
    {
        remove_all_filters();
        parent::tearDown();
    }

    public function testRegistersAbilityInitHooks(): void
    {
        $this->abilities->register();

        $this->assertArrayHasKey('wp_abilities_api_categories_init', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_abilities_api_init', $GLOBALS['__test_wp_filters']);
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testRegistersCategoryAndDestructiveMcpAbilitiesWhenApiExists(): void
    {
        require_once __DIR__ . '/ability-stubs.php';

        $GLOBALS['__wp_registered_ability_categories'] = [];
        $GLOBALS['__wp_registered_abilities'] = [];

        $abilities = new ImportAbilities(new FakeOxygenRuntime());
        $abilities->registerCategory();
        $abilities->registerAbilities();

        $this->assertArrayHasKey(ImportAbilities::CATEGORY, $GLOBALS['__wp_registered_ability_categories']);
        $this->assertArrayHasKey(ImportAbilities::ABILITY_IMPORT_COMPILED, $GLOBALS['__wp_registered_abilities']);
        $this->assertArrayHasKey(ImportAbilities::ABILITY_UNDO_IMPORT, $GLOBALS['__wp_registered_abilities']);
        $this->assertArrayHasKey(ImportAbilities::ABILITY_LIST_UNUSED_CLASSES, $GLOBALS['__wp_registered_abilities']);
        $this->assertArrayHasKey(ImportAbilities::ABILITY_REMOVE_UNUSED_CLASSES, $GLOBALS['__wp_registered_abilities']);

        foreach ([ImportAbilities::ABILITY_IMPORT_COMPILED, ImportAbilities::ABILITY_UNDO_IMPORT, ImportAbilities::ABILITY_REMOVE_UNUSED_CLASSES] as $name) {
            $def = $GLOBALS['__wp_registered_abilities'][$name];
            $this->assertSame(ImportAbilities::CATEGORY, $def['category']);
            $this->assertTrue($def['meta']['mcp']['public']);
            $this->assertTrue($def['meta']['annotations']['destructive']);
            $this->assertTrue($def['meta']['show_in_rest']);
            $this->assertIsCallable($def['permission_callback']);
            $this->assertIsCallable($def['execute_callback']);
        }

        $listDef = $GLOBALS['__wp_registered_abilities'][ImportAbilities::ABILITY_LIST_UNUSED_CLASSES];
        $this->assertSame(ImportAbilities::CATEGORY, $listDef['category']);
        $this->assertTrue($listDef['meta']['mcp']['public']);
        $this->assertTrue($listDef['meta']['annotations']['readonly']);
        $this->assertFalse($listDef['meta']['annotations']['destructive']);
        $this->assertIsCallable($listDef['permission_callback']);
        $this->assertIsCallable($listDef['execute_callback']);

        $removeDef = $GLOBALS['__wp_registered_abilities'][ImportAbilities::ABILITY_REMOVE_UNUSED_CLASSES];
        $this->assertSame(['ids'], $removeDef['input_schema']['required']);
        $this->assertArrayHasKey('dryRun', $removeDef['input_schema']['properties']);
        $this->assertSame('boolean', $removeDef['input_schema']['properties']['dryRun']['type']);
    }

    public function testPermissionCallbackEnforcesCapabilityUnfilteredHtmlAndEditPost(): void
    {
        $this->assertTrue($this->abilities->canExecute(['postId' => 42]));

        // Missing required capability.
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'manage_options';
        $this->assertFalse($this->abilities->canExecute());

        // Missing unfiltered_html.
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'unfiltered_html';
        $this->assertFalse($this->abilities->canExecute());

        // Filtered required capability respected.
        add_filter('oxy_html_converter_required_capability', static fn (): string => 'edit_pages');
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'edit_pages';
        $this->assertFalse($this->abilities->canExecute());

        // Missing edit_post on target post.
        remove_all_filters('oxy_html_converter_required_capability');
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'edit_post';
        $this->assertFalse($this->abilities->canExecute(['target' => ['mode' => 'existing', 'postId' => 42]]));

        // M4: Disallowed draft postType and disallowed existing post type are rejected in canExecute().
        $GLOBALS['__wp_current_user_can'] = true;
        $this->assertFalse($this->abilities->canExecute(['target' => ['mode' => 'draft', 'postType' => 'foo_does_not_exist']]));
        $this->assertFalse($this->abilities->canExecute(['target' => ['mode' => 'draft', 'postType' => 'attachment']]));
        $this->assertTrue($this->abilities->canExecute(['target' => ['mode' => 'draft', 'postType' => 'oxygen_header']]));

        $badExisting = (int) wp_insert_post(['post_type' => 'wp_navigation', 'post_status' => 'publish', 'post_title' => 'Nav']);
        $this->assertFalse($this->abilities->canExecute(['target' => ['mode' => 'existing', 'postId' => $badExisting]]));

        $goodExisting = (int) wp_insert_post(['post_type' => 'breakdance_popup', 'post_status' => 'publish', 'post_title' => 'Promo']);
        $this->assertTrue($this->abilities->canExecute(['target' => ['mode' => 'existing', 'postId' => $goodExisting]]));
    }

    public function testExecuteImportCompiledAndUndoImport(): void
    {
        $result = $this->abilities->executeImportCompiled([
            'html' => '<div class="ohc-card"><p>Hello</p></div>',
            'css' => '.ohc-card { display: flex; }',
            'leftoverCss' => '@media print { .ohc-card { display: block; } }',
            'target' => ['mode' => 'draft', 'title' => 'Agent Page'],
            'options' => ['replace' => false],
        ]);

        $this->assertIsArray($result);
        $this->assertTrue($result['success']);
        $postId = (int) $result['postId'];
        $this->assertGreaterThan(0, $postId);
        $this->assertNotNull($result['cssCodeElementId']);

        $undo = $this->abilities->executeUndoImport(['postId' => $postId]);
        $this->assertIsArray($undo);
        $this->assertTrue($undo['success']);
        $this->assertSame(1, $undo['counts']['removedSubtree']);
    }

    public function testReturnsWpErrorOnInvalidInputOrFailedImport(): void
    {
        $badPayload = $this->abilities->executeImportCompiled(['html' => 123]);
        $this->assertInstanceOf(WP_Error::class, $badPayload);

        $badUndo = $this->abilities->executeUndoImport(['postId' => 0]);
        $this->assertInstanceOf(WP_Error::class, $badUndo);

        $this->runtime->supported = false;
        $this->runtime->unsupportedReason = 'MCP is disabled.';
        $unsupported = $this->abilities->executeImportCompiled(['html' => '<div>Hi</div>']);
        $this->assertInstanceOf(WP_Error::class, $unsupported);
        $this->assertStringContainsString('MCP is disabled', $unsupported->get_error_message());
    }

    public function testListAndRemoveUnusedClassesAbilitiesAndPermissions(): void
    {
        $rec = [
            'id' => 'sel-ab-1',
            'name' => 'ohc-ability-orphan',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['opacity' => '1']],
            'children' => [],
        ];
        $this->runtime->designStore['selectors'] = [$rec];
        $this->journal->recordSelectorsInRegistry([
            'ohc-ability-orphan' => ['id' => 'sel-ab-1', 'hash' => ImportJournal::hashValue($rec), 'cssHash' => '', 'createdByPostId' => 77],
        ]);

        // Permission check enforces required capability, unfiltered_html, and Oxygen design capability.
        $this->assertTrue($this->abilities->canExecuteCleanup());

        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'unfiltered_html';
        $this->assertFalse($this->abilities->canExecuteCleanup());

        $GLOBALS['__wp_current_user_can'] = true;
        $this->runtime->canManageDesignStore = false;
        $this->assertFalse($this->abilities->canExecuteCleanup());

        $this->runtime->canManageDesignStore = null;

        // Read-only list ability returns unused class without removing it.
        $listed = $this->abilities->executeListUnusedClasses([]);
        $this->assertIsArray($listed);
        $this->assertTrue($listed['success']);
        $this->assertSame(1, $listed['count']);
        $this->assertSame('sel-ab-1', $listed['items'][0]['id']);
        $this->assertCount(1, $this->runtime->designStore['selectors']);

        // Remove ability rejects empty/missing ids.
        $emptyErr = $this->abilities->executeRemoveUnusedClasses(['ids' => []]);
        $this->assertInstanceOf(WP_Error::class, $emptyErr);

        // Dry-run previews removal without mutating the design store.
        $dryRun = $this->abilities->executeRemoveUnusedClasses(['ids' => ['sel-ab-1'], 'dryRun' => true]);
        $this->assertIsArray($dryRun);
        $this->assertTrue($dryRun['success']);
        $this->assertTrue($dryRun['dryRun']);
        $this->assertSame(1, $dryRun['removedCount']);
        $this->assertCount(1, $this->runtime->designStore['selectors']);

        // Explicit ids removes only the requested unused class.
        $removed = $this->abilities->executeRemoveUnusedClasses(['ids' => ['sel-ab-1']]);
        $this->assertIsArray($removed);
        $this->assertTrue($removed['success']);
        $this->assertFalse($removed['dryRun']);
        $this->assertSame(1, $removed['removedCount']);
        $this->assertSame([], $this->runtime->designStore['selectors']);
    }

    public function testLazyFactoriesDeferAndCacheImportServiceAcrossExecutions(): void
    {
        $runtimeBuilds = 0;
        $serviceBuilds = 0;

        $runtime = $this->runtime;
        $journal = $this->journal;

        $lazyAbilities = new ImportAbilities(
            null,
            null,
            static function () use (&$runtimeBuilds, $runtime): FakeOxygenRuntime {
                $runtimeBuilds++;
                return $runtime;
            },
            static function () use (&$serviceBuilds, $runtime, $journal): ImportService {
                $serviceBuilds++;
                return new ImportService($runtime, new DialectSanitizer(), $journal);
            },
        );

        // Registering hooks and abilities builds neither OxygenRuntime nor ImportService.
        $lazyAbilities->register();
        $lazyAbilities->registerCategory();
        $lazyAbilities->registerAbilities();
        $this->assertSame(0, $runtimeBuilds);
        $this->assertSame(0, $serviceBuilds);

        // Permission check resolves runtime only, never ImportService.
        $this->assertTrue($lazyAbilities->canExecute(['target' => ['mode' => 'draft', 'postType' => 'page']]));
        $this->assertSame(1, $runtimeBuilds);
        $this->assertSame(0, $serviceBuilds);

        // First ability execution constructs ImportService once.
        $imported = $lazyAbilities->executeImportCompiled([
            'html' => '<div class="ohc-lazy"><p>Lazy</p></div>',
            'css' => '.ohc-lazy { display: block; }',
            'target' => ['mode' => 'draft', 'title' => 'Lazy Test'],
        ]);
        $this->assertIsArray($imported);
        $this->assertTrue($imported['success']);
        $this->assertSame(1, $runtimeBuilds);
        $this->assertSame(1, $serviceBuilds);

        // Subsequent ability executions reuse the same cached ImportService instance.
        $undone = $lazyAbilities->executeUndoImport(['postId' => (int) $imported['postId']]);
        $this->assertIsArray($undone);
        $this->assertTrue($undone['success']);
        $listed = $lazyAbilities->executeListUnusedClasses([]);
        $this->assertIsArray($listed);
        $this->assertTrue($listed['success']);

        $this->assertSame(1, $runtimeBuilds);
        $this->assertSame(1, $serviceBuilds);
    }
}
