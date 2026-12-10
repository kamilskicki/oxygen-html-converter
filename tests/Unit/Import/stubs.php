<?php

declare(strict_types=1);

/**
 * Additional minimal WordPress function stubs required by tests/Unit/Import/*.
 *
 * Kept separate from tests/bootstrap.php so existing bootstrap files stay untouched.
 */

if (!function_exists('get_post')) {
    /**
     * @param int|WP_Post|null $post
     */
    function get_post($post = null): ?WP_Post
    {
        if ($post instanceof WP_Post) {
            return $post;
        }

        $postId = (int) $post;
        if ($postId < 1) {
            return null;
        }

        $stored = $GLOBALS['__wp_posts'][$postId] ?? null;

        return $stored instanceof WP_Post ? $stored : null;
    }
}

if (!function_exists('home_url')) {
    function home_url(string $path = ''): string
    {
        $trimmed = ltrim($path, '/');

        return $trimmed === '' ? 'http://example.test/' : 'http://example.test/' . $trimmed;
    }
}

if (!function_exists('add_query_arg')) {
    /**
     * @param array<string, mixed>|string $keyOrArgs
     * @param mixed                       $valueOrUrl
     */
    function add_query_arg(array|string $keyOrArgs, mixed $valueOrUrl = '', ?string $url = null): string
    {
        if (is_array($keyOrArgs)) {
            $args = $keyOrArgs;
            $baseUrl = is_string($valueOrUrl) ? $valueOrUrl : '';
        } else {
            $args = [$keyOrArgs => $valueOrUrl];
            $baseUrl = $url ?? '';
        }

        $parts = parse_url($baseUrl);
        $query = [];
        if (is_array($parts) && isset($parts['query'])) {
            parse_str($parts['query'], $query);
        }

        foreach ($args as $key => $val) {
            if ($val === null || $val === false) {
                unset($query[$key]);
            } else {
                $query[$key] = $val;
            }
        }

        $baseWithoutQuery = explode('?', $baseUrl, 2)[0];
        $queryString = http_build_query($query);

        return $queryString !== '' ? $baseWithoutQuery . '?' . $queryString : $baseWithoutQuery;
    }
}

if (!function_exists('get_post_type_object')) {
    function get_post_type_object(string $post_type): ?object
    {
        $objects = $GLOBALS['__wp_post_type_objects'] ?? [];
        if (is_array($objects) && isset($objects[$post_type]) && is_object($objects[$post_type])) {
            return $objects[$post_type];
        }

        return null;
    }
}

if (!function_exists('remove_filter')) {
    function remove_filter(string $tag, mixed $callback, int $priority = 10): bool
    {
        if (empty($GLOBALS['__test_wp_filters'][$tag][$priority])) {
            return false;
        }
        $removed = false;
        $kept = [];
        foreach ($GLOBALS['__test_wp_filters'][$tag][$priority] as $item) {
            if ($item['callback'] === $callback) {
                $removed = true;
                continue;
            }
            $kept[] = $item;
        }
        if ($kept === []) {
            unset($GLOBALS['__test_wp_filters'][$tag][$priority]);
        } else {
            $GLOBALS['__test_wp_filters'][$tag][$priority] = $kept;
        }
        if (empty($GLOBALS['__test_wp_filters'][$tag])) {
            unset($GLOBALS['__test_wp_filters'][$tag]);
        }
        return $removed;
    }
}

if (!function_exists('remove_action')) {
    function remove_action(string $tag, mixed $callback, int $priority = 10): bool
    {
        return remove_filter($tag, $callback, $priority);
    }
}

if (!function_exists('has_filter')) {
    function has_filter(string $tag, mixed $callback = false): bool|int
    {
        if (empty($GLOBALS['__test_wp_filters'][$tag])) {
            return false;
        }
        if ($callback === false) {
            return true;
        }
        foreach ($GLOBALS['__test_wp_filters'][$tag] as $priority => $callbacks) {
            foreach ($callbacks as $item) {
                if ($item['callback'] === $callback) {
                    return (int) $priority;
                }
            }
        }
        return false;
    }
}

if (!function_exists('has_action')) {
    function has_action(string $tag, mixed $callback = false): bool|int
    {
        return has_filter($tag, $callback);
    }
}
