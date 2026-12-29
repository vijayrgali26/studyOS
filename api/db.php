<?php
header("Content-Type: application/json");

$config = __DIR__ . "/config.php";
if (is_file($config)) {
    require $config;
} else {
    $host = "127.0.0.1";
    $port = "3307";
    $database = "roomly";
    $username = "root";
    $password = "";
}

try {
    $pdo = new PDO(
        "mysql:host={$host};port={$port};dbname={$database};charset=utf8mb4",
        $username,
        $password,
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]
    );
} catch (PDOException $error) {
    http_response_code(500);
    echo json_encode(["error" => "Database connection failed"]);
    exit;
}

if (isset($_SESSION["user"]["id"]) && basename($_SERVER["SCRIPT_FILENAME"] ?? "") !== "auth.php") {
    $accountStatus = $pdo->prepare("SELECT status FROM user_moderation WHERE user_id = ?");
    $accountStatus->execute([(int) $_SESSION["user"]["id"]]);
    if ($accountStatus->fetchColumn() === "suspended") {
        unset($_SESSION["user"]);
        http_response_code(403);
        echo json_encode(["error" => "This account is currently suspended"]);
        exit;
    }
}
