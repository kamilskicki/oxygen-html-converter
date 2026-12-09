<?php

declare(strict_types=1);

/**
 * Isolated stubs for WordPress 6.9+ Abilities API registration tests.
 */

if (!function_exists('wp_register_ability_category')) {
    /**
     * @param array<string, mixed> $args
     */
    function wp_register_ability_category(string $slug, array $args): void
    {
        $GLOBALS['__wp_registered_ability_categories'][$slug] = $args;
    }
}

if (!function_exists('wp_register_ability')) {
    /**
     * @param array<string, mixed> $args
     */
    function wp_register_ability(string $name, array $args): void
    {
        $GLOBALS['__wp_registered_abilities'][$name] = $args;
    }
}
