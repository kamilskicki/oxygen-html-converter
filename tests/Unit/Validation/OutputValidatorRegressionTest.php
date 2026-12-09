<?php

namespace OxyHtmlConverter\Tests\Unit\Validation;

use OxyHtmlConverter\ElementTypes;
use OxyHtmlConverter\Validation\OutputValidator;
use PHPUnit\Framework\TestCase;

class OutputValidatorRegressionTest extends TestCase
{
    private function node(array $properties = [], string $type = ElementTypes::CONTAINER): array
    {
        return ['id' => 1, 'data' => ['type' => $type, 'properties' => $properties], 'children' => []];
    }

    public function testPropertyErrorsDetermineTheDirectAndStaticValidationResult(): void
    {
        $node = $this->node(['settings' => ['advanced' => ['attributes' => [
            ['name' => 'onclick', 'value' => 'run()'],
        ]]]]);

        $validator = new OutputValidator();
        $this->assertFalse($validator->validateElement($node));
        $this->assertFalse($validator->isValid());
        $this->assertFalse(OutputValidator::validate($node)['valid']);
    }

    public function testChildContractErrorsInvalidateTheParent(): void
    {
        $node = $this->node();
        $node['children'][] = $this->node([], ElementTypes::TEXT_LINK);
        $this->assertFalse((new OutputValidator())->validateElement($node));
    }

    public function testMalformedNestedNodesProduceErrorsInsteadOfTypeErrors(): void
    {
        $nodes = [];
        $node = $this->node();
        $node['children'] = ['bad'];
        $nodes[] = $node;
        $node = $this->node();
        $node['data']['type'] = [];
        $nodes[] = $node;
        $node = $this->node();
        $node['data'] = 'bad';
        $nodes[] = $node;

        foreach ($nodes as $node) {
            $result = OutputValidator::validate($node);
            $this->assertFalse($result['valid']);
            $this->assertNotEmpty($result['errors']);
        }
    }

    public function testMalformedNestedSettingsProduceErrorsInsteadOfTypeErrors(): void
    {
        $settingsCases = [
            ['interactions' => ['interactions' => ['bad']]],
            ['interactions' => ['interactions' => [['trigger' => 'click', 'actions' => ['bad']]]]],
            ['advanced' => ['attributes' => [['name' => [], 'value' => 'ok']]]],
            ['advanced' => ['attributes' => [['name' => 'title', 'value' => []]]]],
        ];

        foreach ($settingsCases as $settings) {
            $result = OutputValidator::validate($this->node(['settings' => $settings]));
            $this->assertFalse($result['valid']);
            $this->assertNotEmpty($result['errors']);
        }
    }

    public function testMalformedConversionFieldsProduceErrorsInsteadOfTypeErrors(): void
    {
        $valid = ['success' => true, 'element' => $this->node()];
        $overrides = [
            ['success' => 'false'],
            ['element' => 'bad'],
            ['cssElement' => 'bad'],
            ['headLinkElements' => 'bad'],
            ['headScriptElements' => [null]],
            ['iconScriptElements' => [false]],
            ['stats' => 'bad'],
        ];

        foreach ($overrides as $override) {
            $validator = new OutputValidator();
            $this->assertFalse($validator->validateConversionResult(array_replace($valid, $override)), json_encode($override));
            $this->assertNotEmpty($validator->getErrors());
        }
    }

    public function testImageMediaLibraryModeDoesNotRequireUrlModeProperty(): void
    {
        $result = OutputValidator::validate($this->node(['content' => ['image' => [
            'from' => 'media_library',
            'media' => ['id' => 42, 'url' => 'https://example.test/image.jpg'],
        ]]], ElementTypes::IMAGE));

        $this->assertTrue($result['valid'], implode("\n", $result['errors']));
        $this->assertFalse(OutputValidator::validate($this->node(['content' => ['image' => [
            'from' => 'url',
        ]]], ElementTypes::IMAGE))['valid']);
    }

    public function testForbiddenFabricatedElementIsAnError(): void
    {
        $this->assertFalse(OutputValidator::validate($this->node([], 'OxygenElements\\Header'))['valid']);
    }

    public function testComponentContractValuesAreValidated(): void
    {
        $result = OutputValidator::validate($this->node(['content' => ['content' => ['block' => [
            'componentId' => 0, 'targets' => [], 'properties' => [],
        ]]]], ElementTypes::COMPONENT));

        $this->assertFalse($result['valid']);
        $this->assertStringContainsString('componentId', implode("\n", $result['errors']));
    }
}
