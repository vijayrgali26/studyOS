<?php
require_once __DIR__ . "/session.php";
require_once __DIR__ . "/db.php";

header("Cache-Control: no-store");
roomly_require_csrf();
$userId = (int) ($_SESSION["user"]["id"] ?? 0);
if ($userId < 1) {
    http_response_code(401);
    echo json_encode(["error" => "Log in to view your notifications"]);
    exit;
}

$method = $_SERVER["REQUEST_METHOD"] ?? "GET";
if ($method === "GET") {
    $statement = $pdo->prepare(
        "SELECT n.id, n.property_id, n.notification_type, n.title, n.message, n.read_at, n.created_at,
                p.name AS property_name
         FROM notifications n
         LEFT JOIN properties p ON p.id = n.property_id
         WHERE n.user_id = ?
         ORDER BY n.created_at DESC, n.id DESC
         LIMIT 100"
    );
    $statement->execute([$userId]);
    $items = $statement->fetchAll(PDO::FETCH_ASSOC);
    $count = $pdo->prepare("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL");
    $count->execute([$userId]);
    echo json_encode(["notifications" => $items, "unread_count" => (int) $count->fetchColumn()]);
    exit;
}

if ($method === "PATCH") {
    $input = json_decode(file_get_contents("php://input"), true);
    if (!is_array($input)) {
        http_response_code(400);
        echo json_encode(["error" => "Invalid notification update"]);
        exit;
    }
    if (!empty($input["all"])) {
        $update = $pdo->prepare("UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE user_id = ? AND read_at IS NULL");
        $update->execute([$userId]);
        echo json_encode(["success" => true, "updated" => $update->rowCount()]);
        exit;
    }
    $notificationId = filter_var($input["id"] ?? null, FILTER_VALIDATE_INT);
    if (!$notificationId || $notificationId < 1) {
        http_response_code(400);
        echo json_encode(["error" => "A valid notification id is required"]);
        exit;
    }
    $update = $pdo->prepare(
        "UPDATE notifications SET read_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND read_at IS NULL"
    );
    $update->execute([$notificationId, $userId]);
    if ($update->rowCount() !== 1) {
        http_response_code(404);
        echo json_encode(["error" => "Unread notification not found"]);
        exit;
    }
    echo json_encode(["success" => true]);
    exit;
}

http_response_code(405);
header("Allow: GET, PATCH");
echo json_encode(["error" => "Method not allowed"]);
