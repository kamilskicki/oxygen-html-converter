<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\OxygenVariableRepository;
use OxyHtmlConverter\Tests\TestCase;

class OxygenVariableRepositoryRegressionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_options'] = [];
    }

    public function testNestedVariableNamesKeepTheirCaseInStoredMeasurements(): void
    {
        $value = 'calc(var(--Gutter, var(--Fallback, 2rem)) + 1px)';
        $variables = (new OxygenVariableRepository())->buildVariablesFromPayload($this->payload('spacing', $value));

        $this->assertSame(['number' => $value, 'unit' => 'custom', 'style' => $value], $variables[0]['value']);
    }

    public function testFractionalUnitsWithoutLeadingZeroArePersisted(): void
    {
        $variables = (new OxygenVariableRepository())->buildVariablesFromPayload($this->payload('spacing', '.5REM'));

        $this->assertCount(1, $variables);
        $this->assertSame(['number' => 0.5, 'unit' => 'rem', 'style' => '.5rem'], $variables[0]['value']);
    }

    public function testModernColorSyntaxKeepsChannelSeparators(): void
    {
        $variables = (new OxygenVariableRepository())->buildVariablesFromPayload($this->payload('colors', 'rgb(255 0 0 / 50%)'));

        $this->assertSame('rgb(255 0 0 / 50%)', $variables[0]['value']);
    }

    public function testCaseDistinctExistingNamesDoNotCaptureNewReferences(): void
    {
        $repository = new OxygenVariableRepository();
        $existing = $repository->buildVariablesFromPayload($this->payload('colors', '#123456'))[0];
        $existing['id'] = 'user-uppercase';
        $existing['cssVariableName'] = 'ohc-Brand';
        update_option(OxygenVariableRepository::OPTION_NAME, wp_json_encode([$existing]));
        $payload = $this->payload('colors', '#abcdef');

        $references = $repository->buildTokenReferencesFromPayload($payload)['items'];
        $this->assertNotSame('user-uppercase', $references[0]['variableId']);
        $save = $repository->saveFromPayload($payload);
        $this->assertSame(1, $save['created']);
        $this->assertSame(['ohc-Brand', 'ohc-brand'], array_column($repository->getExistingVariables(), 'cssVariableName'));
    }

    public function testUpdatingAnImportedNamePreservesItsExistingId(): void
    {
        $repository = new OxygenVariableRepository();
        $existing = $repository->buildVariablesFromPayload($this->payload('colors', '#123456'))[0];
        $existing['id'] = 'ohc-var-legacy-brand';
        update_option(OxygenVariableRepository::OPTION_NAME, wp_json_encode([$existing]));
        $payload = $this->payload('colors', '#abcdef');
        $reference = $repository->buildTokenReferencesFromPayload($payload)['items'][0];

        $repository->saveFromPayload($payload);
        $saved = $repository->getExistingVariables();
        $this->assertSame($reference['variableId'], $saved[0]['id']);
        $this->assertSame('#ABCDEF', $saved[0]['value']);
        $this->assertFalse($repository->saveFromPayload($payload)['saved']);
    }

    private function payload(string $group, string $value): array
    {
        return ['designDocument' => ['tokens' => [$group => [['suggestedName' => 'brand', 'value' => $value]]]]];
    }
}
