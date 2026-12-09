<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\OxygenStorageAdapterFactory;
use OxyHtmlConverter\Services\OxygenTemplateRepository;
use PHPUnit\Framework\TestCase;

final class OxygenTemplateRepositoryRegressionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_next_post_id'] = 1;
    }

    public function testManifestPreservesNativeNullAndObjectSettingsJson(): void
    {
        $repository = new OxygenTemplateRepository();
        foreach (['null', '{}', '{"type":"all-singles","ruleGroups":[],"disabled":true}'] as $json) {
            $spec = $repository->manifestRecordToTemplateSpec(
                $this->record() + ['_oxygen_template_settings' => $json],
                'templates',
                0
            );

            $this->assertSame($json, $spec['_oxygen_template_settings']);
            $result = $repository->createOrUpdateTemplate($spec);
            $this->assertTrue($result['success'], implode(' ', $result['errors'] ?? []));
            $readback = (new OxygenStorageAdapterFactory())->create()->readTemplateSettings($result['postId']);
            $this->assertSame($json, $readback['settingsJson']);
        }
    }

    public function testMalformedExplicitSettingsCannotBecomeAnEverywhereTemplate(): void
    {
        $repository = new OxygenTemplateRepository();
        foreach (['{invalid', '', 'false', '42', ['type' => 'everywhere'], null] as $settings) {
            $spec = $repository->manifestRecordToTemplateSpec(
                $this->record() + ['_oxygen_template_settings' => $settings],
                'templates',
                0
            );

            $result = $repository->createOrUpdateTemplate($spec);
            $this->assertFalse($result['success'], var_export($settings, true));
            $this->assertSame(422, $result['status']);
            $this->assertSame([], $GLOBALS['__wp_posts']);
        }
    }

    public function testMalformedDecodedSettingsCannotBecomeAnEverywhereTemplate(): void
    {
        $repository = new OxygenTemplateRepository();
        foreach (['templateSettings', 'settings'] as $field) {
            $spec = $repository->manifestRecordToTemplateSpec(
                $this->record() + [$field => 'invalid'],
                'templates',
                0
            );

            $result = $repository->createOrUpdateTemplate($spec);
            $this->assertFalse($result['success']);
            $this->assertSame([], $GLOBALS['__wp_posts']);
        }
    }

    public function testMissingSettingsStillUseTheDefault(): void
    {
        $repository = new OxygenTemplateRepository();
        $spec = $repository->manifestRecordToTemplateSpec($this->record(), 'templates', 0);
        $settings = json_decode($spec['_oxygen_template_settings'], true);

        $this->assertSame('everywhere', $settings['type']);
        $this->assertTrue($repository->validateTemplateSpec($spec)['valid']);
    }

    public function testMalformedManifestPostIdCannotOverwriteAnExistingTemplate(): void
    {
        $repository = new OxygenTemplateRepository();
        $created = $repository->createOrUpdateTemplate(
            $repository->manifestRecordToTemplateSpec($this->record(), 'templates', 0)
        );
        $this->assertSame(1, $created['postId']);
        foreach ([[1], true, 1.5, new \stdClass()] as $postId) {
            $record = $this->record();
            $record['title'] = 'Must not overwrite';
            $record['postId'] = $postId;
            $result = $repository->createOrUpdateTemplate(
                $repository->manifestRecordToTemplateSpec($record, 'templates', 0)
            );

            $this->assertFalse($result['success']);
            $this->assertSame(422, $result['status']);
            $this->assertSame('Regression template', $GLOBALS['__wp_posts'][1]->post_title);
            $this->assertCount(1, $GLOBALS['__wp_posts']);
        }
    }

    public function testDirectTemplateSpecRejectsMalformedIdAndAcceptsNumericStringId(): void
    {
        $repository = new OxygenTemplateRepository();
        $spec = $repository->manifestRecordToTemplateSpec($this->record(), 'templates', 0);
        $created = $repository->createOrUpdateTemplate($spec);
        $spec['ID'] = [1];
        $this->assertFalse($repository->createOrUpdateTemplate($spec)['success']);
        $spec['ID'] = (string) $created['postId'];
        $updated = $repository->createOrUpdateTemplate($spec);
        $this->assertTrue($updated['success']);
        $this->assertSame('updated', $updated['action']);
        $this->assertSame($created['postId'], $updated['postId']);
    }

    private function record(): array
    {
        return [
            'title' => 'Regression template',
            'documentTree' => [
                'root' => [
                    'id' => 0,
                    'data' => ['type' => 'root', 'properties' => []],
                    'children' => [],
                ],
                '_nextNodeId' => 1,
                'exportedLookupTable' => [],
                'status' => 'exported',
            ],
        ];
    }
}
