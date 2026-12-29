<?php
if (session_status() !== PHP_SESSION_ACTIVE) {
    $https = isset($_SERVER["HTTPS"]) && $_SERVER["HTTPS"] !== "off";
    session_set_cookie_params([
        "httponly" => true,
        "secure" => $https,
        "samesite" => "Lax",
        "path" => "/"
    ]);
    session_start();
}

if (!isset($_SESSION["csrf_token"]) || !is_string($_SESSION["csrf_token"])) {
    $_SESSION["csrf_token"] = bin2hex(random_bytes(32));
}

function roomly_csrf_token() {
    return $_SESSION["csrf_token"];
}

function roomly_require_csrf() {
    $method = $_SERVER["REQUEST_METHOD"] ?? "GET";
    if (!in_array($method, ["POST", "PUT", "PATCH", "DELETE"], true)) {
        return;
    }
    $headerName = "HTTP_X_CSRF_TOKEN";
    $submitted = $_SERVER[$headerName] ?? "";
    if (!is_string($submitted) || !hash_equals($_SESSION["csrf_token"], $submitted)) {
        http_response_code(403);
        header("Content-Type: application/json");
        echo json_encode(["error" => "Invalid CSRF token"]);
        exit;
    }
}
