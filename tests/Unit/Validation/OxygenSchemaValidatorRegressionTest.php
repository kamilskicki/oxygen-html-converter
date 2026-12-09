<?php

namespace OxyHtmlConverter\Tests\Unit\Validation;

use OxyHtmlConverter\Validation\OxygenSchemaValidator;
use PHPUnit\Framework\TestCase;

class OxygenSchemaValidatorRegressionTest extends TestCase
{
    private function node(array $properties = []): array
    {
        return ['id' => 0, 'data' => ['type' => 'root', 'properties' => $properties], 'children' => []];
    }

    public function testTreeMetadataIsOptionalAsInTheDataContract(): void
    {
        $validator = new OxygenSchemaValidator();
        $tree = ['root' => $this->node()];
        $this->assertTrue($validator->validateTree($tree)['valid']);
        $this->assertTrue($validator->validatePageDocumentEnvelope(['tree_json_string' => json_encode($tree)])['valid']);
        $tree['_nextNodeId'] = 1;
        $this->assertTrue($validator->validateTree($tree)['valid']);
        $tree['_nextNodeId'] = null;
        $this->assertFalse($validator->validateTree($tree)['valid']);
    }

    public function testExportedLookupEntriesAreValidatedAsNodes(): void
    {
        $validator = new OxygenSchemaValidator();
        foreach ([null, ['bad'], [['id' => -1, 'data' => [], 'children' => []]]] as $lookup) {
            $result = $validator->validateTree([
                'root' => $this->node(), '_nextNodeId' => 1, 'status' => 'exported', 'exportedLookupTable' => $lookup,
            ]);
            $this->assertFalse($result['valid']);
            $this->assertStringContainsString('$.exportedLookupTable', json_encode($result['errors']));
        }
    }

    public function testPropertyGroupsMustBeObjectsWhenPresent(): void
    {
        $validator = new OxygenSchemaValidator();
        foreach (['content', 'design', 'settings', 'meta'] as $group) {
            foreach ([null, 'bad', 42, false, ['bad']] as $value) {
                $result = $validator->validateNode($this->node([$group => $value]));
                $this->assertFalse($result['valid'], $group . ': ' . json_encode($value));
                $this->assertSame('$.data.properties.' . $group, $result['errors'][0]['path']);
            }
            $this->assertTrue($validator->validateNode($this->node([$group => []]))['valid']);
            $this->assertTrue($validator->validateNode($this->node([$group => new \stdClass()]))['valid']);
        }
    }

    public function testChildrenMustBeAJsonList(): void
    {
        $node = $this->node();
        $node['children'] = ['child' => $this->node()];
        $result = (new OxygenSchemaValidator())->validateNode($node);
        $this->assertFalse($result['valid']);
        $this->assertSame('$.children', $result['errors'][0]['path']);
    }

    public function testComponentTargetNodeIdCannotBeNegative(): void
    {
        $node = $this->node(['content' => ['content' => ['block' => [
            'componentId' => 42,
            'targets' => [['nodeId' => -1, 'propertyKey' => 'title', 'controlPath' => 'content.content.text']],
            'properties' => [],
        ]]]]);
        $node['data']['type'] = 'OxygenElements\\Component';
        $result = (new OxygenSchemaValidator())->validateComponentInstance($node);
        $this->assertFalse($result['valid']);
        $this->assertSame('$.data.properties.content.content.block.targets[0].nodeId', $result['errors'][0]['path']);
    }
}
