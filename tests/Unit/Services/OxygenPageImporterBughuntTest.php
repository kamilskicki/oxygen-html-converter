<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\ElementTypes;
use OxyHtmlConverter\Services\GlobalStyleRepository;
use OxyHtmlConverter\Services\OxygenPageImporter;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

final class OxygenPageImporterBughuntTest extends TestCase
{
    protected function setUp(): void
    {
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_next_post_id'] = 1;
        $GLOBALS['__wp_cleaned_post_cache'] = [];
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_get_post_meta_returns_unslashed'] = true;
        remove_all_filters();
    }

    protected function tearDown(): void
    {
        unset($GLOBALS['__wp_get_post_meta_returns_unslashed']);
        remove_all_filters();
    }

    public function testRollbackDeletesNewPageWhenSlugAlreadyExistsWithoutReplacement(): void
    {
        $originalId = $this->existingPage();
        $originalPost = clone $GLOBALS['__wp_posts'][$originalId];
        $importer = new OxygenPageImporter();
        $import = $importer->import($this->pagePayload());

        $this->assertTrue($import['success'], json_encode($import));
        $this->assertNotSame($originalId, $import['postId']);
        $rollback = $importer->rollback($import['postId']);

        $this->assertTrue($rollback['success'], json_encode($rollback));
        $this->assertSame([$originalId], array_keys($GLOBALS['__wp_posts']));
        $this->assertEquals($originalPost, $GLOBALS['__wp_posts'][$originalId]);
        $this->assertSame('original-document', get_post_meta($originalId, '_oxygen_data', true));
    }

    public function testFailedImportDeletesNewPageWhenSlugAlreadyExistsWithoutReplacement(): void
    {
        $originalId = $this->existingPage();
        $styles = new class extends GlobalStyleRepository {
            public function saveFromPayload(array $payload): array
            {
                throw new \RuntimeException('Injected style persistence failure.');
            }
        };

        $result = (new OxygenPageImporter(null, null, $styles))->import($this->pagePayload());

        $this->assertFalse($result['success']);
        $this->assertTrue($result['restore']['success']);
        $this->assertSame([$originalId], array_keys($GLOBALS['__wp_posts']));
    }

    public function testUnknownExplicitRollbackIdDoesNotFallBackToLegacyPageBackup(): void
    {
        $postId = $this->existingPage();
        update_post_meta($postId, OxygenPageImporter::ROLLBACK_META_KEY, 'previous-document');

        $result = (new OxygenPageImporter())->rollback($postId, '0123456789abcdef');

        $this->assertFalse($result['success']);
        $this->assertSame(404, $result['status']);
        $this->assertSame('original-document', get_post_meta($postId, '_oxygen_data', true));
        $this->assertSame('previous-document', get_post_meta($postId, OxygenPageImporter::ROLLBACK_META_KEY, true));
    }

    #[RunInSeparateProcess]
    public function testFailedLegacyRollbackKeepsBackupAndManifestAvailableForRetry(): void
    {
        eval('namespace OxyHtmlConverter\\Services; function update_post_meta($postId, $key, $value) { if ($key === "_oxygen_data") { return false; } return \\update_post_meta($postId, $key, $value); }');
        $postId = $this->existingPage();
        update_post_meta($postId, OxygenPageImporter::ROLLBACK_META_KEY, 'previous-document');
        $manifest = json_encode(['postId' => $postId, 'rollback' => ['available' => true]]);
        update_post_meta($postId, OxygenPageImporter::MANIFEST_META_KEY, wp_slash($manifest));

        $result = (new OxygenPageImporter())->rollback($postId);

        $this->assertFalse($result['success']);
        $this->assertSame(500, $result['status']);
        $this->assertSame('original-document', get_post_meta($postId, '_oxygen_data', true));
        $this->assertSame('previous-document', get_post_meta($postId, OxygenPageImporter::ROLLBACK_META_KEY, true));
        $this->assertSame($manifest, get_post_meta($postId, OxygenPageImporter::MANIFEST_META_KEY, true));
    }

    #[RunInSeparateProcess]
    public function testLegacyRollbackAcceptsUnchangedMetaWhenWriteReturnsFalse(): void
    {
        eval('namespace OxyHtmlConverter\\Services; function update_post_meta($postId, $key, $value) { if ($key === "_oxygen_data") { return false; } return \\update_post_meta($postId, $key, $value); }');
        $postId = $this->existingPage();
        update_post_meta($postId, OxygenPageImporter::ROLLBACK_META_KEY, 'original-document');

        $result = (new OxygenPageImporter())->rollback($postId);

        $this->assertTrue($result['success'], json_encode($result));
        $this->assertSame('', get_post_meta($postId, OxygenPageImporter::ROLLBACK_META_KEY, true));
    }

    #[RunInSeparateProcess]
    public function testSiteKitManifestWriteFailureRestoresPreviousRegistry(): void
    {
        eval('namespace OxyHtmlConverter\\Services; function update_post_meta($postId, $key, $value) { if ($key === "_oxy_html_converter_import_manifest") { return false; } return \\update_post_meta($postId, $key, $value); }');
        $registry = ['version' => 1, 'manifests' => ['fedcba9876543210' => ['kind' => 'site-kit']], 'postIndex' => [99 => 'fedcba9876543210']];
        update_option(OxygenPageImporter::SITE_KIT_MANIFESTS_OPTION, $registry);

        $result = (new OxygenPageImporter())->importSiteKit(['pages' => [$this->pagePayload()]]);

        $this->assertFalse($result['success']);
        $this->assertTrue($result['restore']['success'], json_encode($result));
        $this->assertSame([], $GLOBALS['__wp_posts']);
        $this->assertSame($registry, get_option(OxygenPageImporter::SITE_KIT_MANIFESTS_OPTION));
    }

    public function testRollbackRegeneratesCacheAfterRestoringPageDocument(): void
    {
        $postId = $this->existingPage();
        $importer = new OxygenPageImporter();
        $import = $importer->import(array_merge($this->pagePayload(), ['replaceExisting' => true]));
        $this->assertTrue($import['success'], json_encode($import));

        $cachedDocuments = [];
        add_filter('oxy_html_converter_skip_cli_cache_refresh', static fn (): bool => false);
        add_filter('oxy_html_converter_cache_generator', static function () use (&$cachedDocuments): callable {
            return static function (int $id) use (&$cachedDocuments): void {
                $cachedDocuments[] = get_post_meta($id, '_oxygen_data', true);
            };
        });

        $rollback = $importer->rollback($postId);

        $this->assertTrue($rollback['success'], json_encode($rollback));
        $this->assertSame(['original-document'], $cachedDocuments);
    }

    public function testRollbackDoesNotRegenerateCacheForDeletedImportedPage(): void
    {
        $importer = new OxygenPageImporter();
        $import = $importer->import($this->pagePayload());
        $this->assertTrue($import['success'], json_encode($import));

        $cachedPostIds = [];
        add_filter('oxy_html_converter_skip_cli_cache_refresh', static fn (): bool => false);
        add_filter('oxy_html_converter_cache_generator', static function () use (&$cachedPostIds): callable {
            return static function (int $id) use (&$cachedPostIds): void {
                $cachedPostIds[] = $id;
            };
        });

        $rollback = $importer->rollback($import['postId']);

        $this->assertTrue($rollback['success'], json_encode($rollback));
        $this->assertSame([], $GLOBALS['__wp_posts']);
        $this->assertSame([], $cachedPostIds);
    }

    public function testFailedRollbackRegeneratesCacheAfterCompensation(): void
    {
        $postId = $this->existingPage();
        $cachedDocuments = [];
        add_filter('oxy_html_converter_skip_cli_cache_refresh', static fn (): bool => false);
        add_filter('oxy_html_converter_cache_generator', static function () use (&$cachedDocuments): callable {
            return static function (int $id) use (&$cachedDocuments): void {
                $cachedDocuments[] = get_post_meta($id, '_oxygen_data', true);
            };
        });
        $snapshot = ['stores' => [
            ['storeType' => 'unsupported', 'store' => 'injected_failure'],
            ['storeType' => 'post_meta', 'postId' => $postId, 'key' => '_oxygen_data', 'oldExists' => true, 'oldValue' => 'previous-document'],
            ['storeType' => 'cache', 'postId' => $postId],
        ]];

        $method = new \ReflectionMethod(OxygenPageImporter::class, 'restoreRollbackSnapshot');
        $result = $method->invoke(new OxygenPageImporter(), $snapshot);

        $this->assertFalse($result['success']);
        $this->assertSame('original-document', get_post_meta($postId, '_oxygen_data', true));
        $this->assertSame(['original-document'], $cachedDocuments);
    }

    /** @return array<string, mixed> */
    private function pagePayload(): array
    {
        return [
            'title' => 'Imported page',
            'slug' => 'existing-page',
            'documentTree' => [
                'root' => [
                    'id' => 0,
                    'data' => ['type' => 'root', 'properties' => []],
                    'children' => [[
                        'id' => 1,
                        'data' => ['type' => ElementTypes::TEXT, 'properties' => [
                            'content' => ['content' => ['text' => 'Imported text']],
                        ]],
                        'children' => [],
                    ]],
                ],
                '_nextNodeId' => 2,
                'exportedLookupTable' => [],
            ],
        ];
    }

    private function existingPage(): int
    {
        $postId = wp_insert_post([
            'post_title' => 'Original page',
            'post_name' => 'existing-page',
            'post_content' => 'Original content',
        ], true);
        update_post_meta($postId, '_oxygen_data', 'original-document');
        return $postId;
    }
}
