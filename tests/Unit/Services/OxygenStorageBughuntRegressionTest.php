<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\OxygenSelectorRepository;
use OxyHtmlConverter\Services\OxygenStorageAdapterFactory;
use PHPUnit\Framework\TestCase;

final class OxygenStorageBughuntRegressionTest extends TestCase
{
    protected function setUp(): void
    {
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_next_post_id'] = 1;
        // The shared stub retains slashes on write; this models WordPress's
        // unslashed readback without changing the bootstrap used by other agents.
        $GLOBALS['__wp_get_post_meta_returns_unslashed'] = true;
    }

    protected function tearDown(): void
    {
        unset($GLOBALS['__wp_get_post_meta_returns_unslashed']);
    }

    public function testSnapshotRestorePreservesEscapedPostMeta(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        $original = wp_json_encode(['text' => 'A "quote", C:\\assets\\image.svg']);
        update_post_meta(17, '_oxygen_ai_settings', wp_slash($original));
        $snapshot = $adapter->captureRollbackSnapshot(['post_meta:17:_oxygen_ai_settings']);
        update_post_meta(17, '_oxygen_ai_settings', 'changed');

        $restored = $adapter->restoreRollbackSnapshot($snapshot);

        $this->assertTrue($restored['success']);
        $this->assertSame($original, get_post_meta(17, '_oxygen_ai_settings', true));
    }

    public function testTemplateSettingsBackupPreservesEncodedString(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        $payload = $this->fixture('template-settings');
        $postId = wp_insert_post(['post_type' => 'oxygen_template']);
        $payload['ID'] = $postId;
        $original = wp_json_encode($payload['_oxygen_template_settings']);
        update_post_meta($postId, '_oxygen_template_settings', wp_slash($original));

        $result = $adapter->createOrUpdateDocumentPost($payload);

        $this->assertTrue($result['success'], implode(' ', $result['errors'] ?? []));
        $this->assertSame($original, get_post_meta($postId, '_oxy_html_converter_previous_oxygen_template_settings', true));
    }

    public function testBlockBackupsPreserveQuotedPostAndSettingsJson(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        $title = 'A "quoted" block in C:\\blocks';
        $postId = wp_insert_post(['post_type' => 'oxygen_block', 'post_title' => $title]);
        $original = wp_json_encode(['preview' => [], 'label' => $title]);
        update_post_meta($postId, '_breakdance_block_settings', wp_slash($original));

        $result = $adapter->writeBlock($this->tree(), ['preview' => [], '_post' => ['ID' => $postId]]);

        $this->assertTrue($result['success'], implode(' ', $result['errors'] ?? []));
        $this->assertSame($original, get_post_meta($postId, '_oxy_html_converter_previous_breakdance_block_settings', true));
        $postBackup = json_decode(get_post_meta($postId, '_oxy_html_converter_previous_oxygen_block_post', true), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame($title, $postBackup['post_title']);
    }

    public function testFailedBlockUpdateRestoresOriginalDocumentWithoutUnslashingItAgain(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        $postId = wp_insert_post(['post_type' => 'oxygen_block', 'post_title' => 'Original']);
        $this->assertTrue($adapter->writePageDocument($postId, $this->tree())['success']);
        $original = get_post_meta($postId, '_oxygen_data', true);
        $settings = ['preview' => [], '_post' => ['ID' => $postId, 'post_title' => 'Changed']];
        $settings['recursive'] = &$settings;
        $changedTree = $this->tree();
        $changedTree['root']['children'][0]['data']['properties']['content']['content']['text'] = 'Changed';

        $result = $adapter->writeBlock($changedTree, $settings);

        $this->assertFalse($result['success']);
        $this->assertTrue($result['rollback']['restoredOxygenData']);
        $this->assertSame($original, get_post_meta($postId, '_oxygen_data', true));
        $this->assertSame('Original', $GLOBALS['__wp_posts'][$postId]->post_title);
    }

    public function testGlobalSettingsReadDecodesNativeJsonStringEnvelope(): void
    {
        $settings = $this->fixture('global-settings')['oxygen_global_settings_json_string'];
        // Oxygen save_global_settings passes JSON to set_global_option, which
        // JSON-encodes that string once more before update_option.
        update_option('oxygen_global_settings_json_string', wp_json_encode(wp_json_encode($settings)));

        $result = (new OxygenStorageAdapterFactory())->create()->readGlobalSettings();

        $this->assertSame($settings, $result['settings']);
    }

    public function testGlobalSettingsReadStillAcceptsDecodedAndSingleEncodedValues(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        $settings = $this->fixture('global-settings')['oxygen_global_settings_json_string'];
        foreach ([$settings, wp_json_encode($settings), 'invalid', 'null'] as $stored) {
            update_option('oxygen_global_settings_json_string', $stored);
            $this->assertSame(in_array($stored, ['invalid', 'null'], true) ? [] : $settings, $adapter->readGlobalSettings()['settings']);
        }
    }

    public function testImportPreservesExistingCustomSelectorTypeAndName(): void
    {
        $custom = $this->selector('custom-1', 'body > main');
        $custom['type'] = 'custom';
        update_option('oxygen_oxy_selectors_json_string', wp_json_encode([$custom]));

        (new OxygenSelectorRepository())->savePayload(['selectors' => [$this->selector('class-1', 'card')]]);

        $stored = json_decode(get_option('oxygen_oxy_selectors_json_string'), true);
        $this->assertSame('custom', $stored[0]['type']);
        $this->assertSame('body > main', $stored[0]['name']);
        $mirror = json_decode(get_option('oxygen_breakdance_classes_json_string'), true);
        $this->assertSame('custom', $mirror[0]['type']);
        $this->assertSame('body > main', $mirror[0]['name']);
        $this->assertSame('.card', $mirror[1]['name']);
    }

    public function testSelectorNormalizationPreservesObjectPropertiesIncludingChildren(): void
    {
        $properties = (object) ['typography' => ['color' => '#123456']];
        $selector = $this->selector('class-1', 'card');
        $selector['properties'] = $properties;
        $selector['children'] = [['id' => 'hover-1', 'name' => '&:hover', 'properties' => $properties]];

        $normalized = (new OxygenSelectorRepository())->normalizeSelectorRecords([$selector]);

        $this->assertSame($properties, $normalized[0]['properties']);
        $this->assertSame($properties, $normalized[0]['children'][0]['properties']);
    }

    public function testImportRetainsExistingEmptyCollections(): void
    {
        update_option('oxygen_oxy_selectors_collections_json_string', wp_json_encode(['Empty group', 'Theme']));

        (new OxygenSelectorRepository())->savePayload([
            'selectors' => [$this->selector('class-1', 'card')],
            'collections' => ['Theme', 'Imported HTML', 'Imported HTML'],
        ]);

        $collections = json_decode(get_option('oxygen_oxy_selectors_collections_json_string'), true);
        $this->assertSame(['Empty group', 'Theme', 'Imported HTML'], $collections);
    }

    public function testMalformedSelectorRecordsReturnValidationFailure(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        foreach ([null, false, 7, 'invalid', new \stdClass()] as $invalid) {
            $result = $adapter->writeSelectors([$invalid], []);
            $this->assertFalse($result['success']);
            $this->assertSame(422, $result['status']);
        }
        $this->assertSame([], $GLOBALS['__wp_options']);
    }

    public function testMalformedVariableRecordsReturnValidationFailure(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        foreach ([null, false, 7, 'invalid', new \stdClass()] as $invalid) {
            $result = $adapter->writeVariables([$invalid], []);
            $this->assertFalse($result['success']);
            $this->assertSame(422, $result['status']);
        }
        $this->assertSame([], $GLOBALS['__wp_options']);
    }

    public function testUnencodableSelectorsDoNotOverwriteEitherOption(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        update_option('oxygen_oxy_selectors_json_string', '[{"id":"existing"}]');
        update_option('oxygen_oxy_selectors_collections_json_string', '["Existing"]');
        $before = $GLOBALS['__wp_options'];
        $selector = $this->selector('class-1', 'card');
        $selector['properties'] = ['size' => ['width' => ['number' => INF, 'unit' => 'px', 'style' => '1px']]];

        $result = $adapter->writeSelectors([$selector], ['Imported HTML']);

        $this->assertFalse($result['success']);
        $this->assertSame(500, $result['status']);
        $this->assertSame($before, $GLOBALS['__wp_options']);
    }

    public function testUnencodableVariablesDoNotOverwriteEitherOption(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        update_option('oxygen_variables_json_string', '[{"id":"existing"}]');
        update_option('oxygen_variables_collections_json_string', '["Existing"]');
        $before = $GLOBALS['__wp_options'];
        $variable = ['id' => 'number-1', 'cssVariableName' => 'count', 'label' => 'Count', 'type' => 'number', 'value' => NAN, 'collection' => 'Imported HTML'];

        $result = $adapter->writeVariables([$variable], ['Imported HTML']);

        $this->assertFalse($result['success']);
        $this->assertSame(500, $result['status']);
        $this->assertSame($before, $GLOBALS['__wp_options']);
    }

    public function testUnencodableGlobalSettingsDoNotOverwriteTheOption(): void
    {
        $adapter = (new OxygenStorageAdapterFactory())->create();
        $settings = $this->fixture('global-settings')['oxygen_global_settings_json_string'];
        update_option('oxygen_global_settings_json_string', wp_json_encode($settings));
        $before = $GLOBALS['__wp_options'];
        $settings['settings']['typography']['base_size']['number'] = INF;

        $result = $adapter->writeGlobalSettings($settings);

        $this->assertFalse($result['success']);
        $this->assertSame(500, $result['status']);
        $this->assertSame($before, $GLOBALS['__wp_options']);
    }

    private function selector(string $id, string $name): array
    {
        return ['id' => $id, 'name' => $name, 'type' => 'class', 'collection' => 'Imported HTML', 'children' => [], 'properties' => new \stdClass()];
    }

    private function tree(): array
    {
        return ['root' => ['id' => 0, 'data' => ['type' => 'root', 'properties' => []], 'children' => [
            ['id' => 1, 'data' => ['type' => 'OxygenElements\\Text', 'properties' => ['content' => ['content' => ['text' => 'A "quote" in C:\\assets']]]], 'children' => []],
        ]]];
    }

    private function fixture(string $name): array
    {
        $path = dirname(__DIR__, 3) . '/src/Contracts/oxygen6-contracts/' . $name . '.json';
        return json_decode(file_get_contents($path), true, 512, JSON_THROW_ON_ERROR)['payload'];
    }
}
