<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\SiteConfigurationImporter;
use PHPUnit\Framework\TestCase;

final class SiteConfigurationImporterBughuntTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_nav_menus'] = [];
        $GLOBALS['__wp_nav_menu_items'] = [];
        $GLOBALS['__wp_theme_mods'] = [];
        $GLOBALS['__wp_next_nav_menu_id'] = 1;
        $GLOBALS['__wp_next_nav_menu_item_id'] = 1000;
        unset($GLOBALS['__wp_update_nav_menu_item_result']);
    }

    public function testTitleOnlyMenusAreSelectedOnRepeatAndSurviveItsRollback(): void
    {
        $importer = new SiteConfigurationImporter();
        $manifest = ['menus' => [['title' => 'Primary navigation']]];
        $first = $importer->apply($manifest, []);
        $second = $importer->apply($manifest, []);

        self::assertTrue($first['success']);
        self::assertTrue($second['success']);
        self::assertSame('selected', $second['menus'][0]['action']);
        self::assertTrue($importer->restore($second['rollback'])['success']);
        self::assertCount(1, $GLOBALS['__wp_nav_menus']);
    }

    public function testUnnamedMenuRecordsUseDistinctStableDefaults(): void
    {
        $importer = new SiteConfigurationImporter();
        $manifest = ['menus' => [['id' => 'header-menu'], ['id' => 'footer-menu']]];
        $first = $importer->apply($manifest, []);
        $second = $importer->apply($manifest, []);

        self::assertTrue($first['success']);
        self::assertTrue($second['success']);
        self::assertSame(['Menu 1', 'Menu 2'], array_column($first['menus'], 'name'));
        self::assertSame(['selected', 'selected'], array_column($second['menus'], 'action'));
    }

    public function testInvalidStructuredHomepageReferenceReturnsValidationErrorWithoutWarning(): void
    {
        set_error_handler(static function (int $severity, string $message): void {
            throw new \ErrorException($message, 0, $severity);
        });
        try {
            $result = (new SiteConfigurationImporter())->apply(['homepage' => ['pageId' => ['slug' => 'missing']]], []);
        } finally {
            restore_error_handler();
        }

        self::assertFalse($result['success']);
        self::assertSame(422, $result['status']);
        self::assertStringContainsString('missing', $result['errors'][0]);
        self::assertSame([], $result['rollback']['stores']);
    }

    public function testMenuOnlyRollbackPreservesUnrelatedHomepageAndPlacements(): void
    {
        update_option('page_on_front', 10);
        set_theme_mod('nav_menu_locations', ['primary' => 10]);
        $importer = new SiteConfigurationImporter();
        $result = $importer->apply(['menus' => [['name' => 'Unplaced menu']]], []);
        self::assertTrue($result['success']);

        update_option('page_on_front', 20);
        set_theme_mod('nav_menu_locations', ['primary' => 20]);
        self::assertTrue($importer->restore($result['rollback'])['success']);
        self::assertSame(20, get_option('page_on_front'));
        self::assertSame(['primary' => 20], get_theme_mod('nav_menu_locations'));
        self::assertSame([], $GLOBALS['__wp_nav_menus']);
    }

    public function testHomepageRollbackPreservesUnspecifiedPostsPage(): void
    {
        update_option('page_for_posts', 10);
        $importer = new SiteConfigurationImporter();
        $result = $importer->apply(['homepage' => 'home'], [['id' => 'home', 'postId' => 30]]);
        self::assertTrue($result['success']);

        update_option('page_for_posts', 20);
        self::assertTrue($importer->restore($result['rollback'])['success']);
        self::assertSame(20, get_option('page_for_posts'));
    }
}
