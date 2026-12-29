<?php
require_once __DIR__ . "/session.php";
require_once __DIR__ . "/db.php";

header("Cache-Control: no-store");
roomly_require_csrf();
$userId = (int) ($_SESSION["user"]["id"] ?? 0);
if ($userId < 1) {
    http_response_code(401);
    echo json_encode(["error" => "Log in to manage visit requests"]);
    exit;
}
$studentRole = $pdo->prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role = 'student'");
$studentRole->execute([$userId]);
if (!$studentRole->fetchColumn()) {
    http_response_code(403);
    echo json_encode(["error" => "Student role required for visit requests"]);
    exit;
}

$method = $_SERVER["REQUEST_METHOD"];
if ($method === "GET") {
    $statement = $pdo->prepare(
        "SELECT v.id, v.property_id, v.requested_at, v.message, v.status, v.created_at,
                p.name AS property_name, p.city, p.area
         FROM property_visits v
         JOIN properties p ON p.id = v.property_id
         WHERE v.student_id = ?
         ORDER BY v.requested_at DESC"
    );
    $statement->execute([$userId]);
    echo json_encode(["visits" => $statement->fetchAll(PDO::FETCH_ASSOC)]);
    exit;
}

$rawInput = file_get_contents("php://input");
$input = json_decode($rawInput, true);
if (!is_array($input)) {
    parse_str($rawInput, $input);
}
if (!is_array($input)) {
    $input = [];
}

if ($method === "POST") {
    $propertyId = filter_var($input["property_id"] ?? null, FILTER_VALIDATE_INT);
    $requestedAt = trim((string) ($input["requested_at"] ?? ""));
    $message = trim((string) ($input["message"] ?? ""));
    $parsedDate = DateTimeImmutable::createFromFormat("!Y-m-d\\TH:i", $requestedAt);
    $dateErrors = DateTimeImmutable::getLastErrors();
    if (!$propertyId || !$parsedDate ||
        ($dateErrors !== false && ($dateErrors["warning_count"] || $dateErrors["error_count"])) ||
        $parsedDate->format("Y-m-d\\TH:i") !== $requestedAt ||
        $parsedDate <= new DateTimeImmutable() || mb_strlen($message) > 1000) {
        http_response_code(400);
        echo json_encode(["error" => "Choose a valid future visit time and a message under 1,000 characters"]);
        exit;
    }

    $property = $pdo->prepare("SELECT id FROM properties WHERE id = ?");
    $property->execute([$propertyId]);
    if (!$property->fetchColumn()) {
        http_response_code(404);
        echo json_encode(["error" => "Property not found"]);
        exit;
    }
    $insert = $pdo->prepare(
        "INSERT INTO property_visits (student_id, property_id, requested_at, message)
         VALUES (?, ?, ?, ?)"
    );
    $insert->execute([$userId, $propertyId, $parsedDate->format("Y-m-d H:i:s"), $message ?: null]);
    $propertyName = $pdo->prepare("SELECT name FROM properties WHERE id = ?");
    $propertyName->execute([$propertyId]);
    $notify = $pdo->prepare(
        "INSERT INTO notifications (user_id, property_id, notification_type, title, message)
         VALUES (?, ?, 'visit', 'Visit request sent', ?)"
    );
    $notify->execute([$userId, $propertyId, "Your visit request for " . $propertyName->fetchColumn() . " was submitted."]);
    http_response_code(201);
    echo json_encode(["success" => true, "visit_id" => (int) $pdo->lastInsertId(), "status" => "pending"]);
    exit;
}

if ($method === "DELETE") {
    $visitId = filter_var($_GET["id"] ?? null, FILTER_VALIDATE_INT);
    if (!$visitId) {
        http_response_code(400);
        echo json_encode(["error" => "A valid visit id is required"]);
        exit;
    }
    $cancel = $pdo->prepare(
        "UPDATE property_visits SET status = 'cancelled'
         WHERE id = ? AND student_id = ? AND status IN ('pending', 'scheduled')"
    );
    $propertyLookup = $pdo->prepare(
        "SELECT v.property_id, p.name
         FROM property_visits v JOIN properties p ON p.id = v.property_id
         WHERE v.id = ? AND v.student_id = ?"
    );
    $propertyLookup->execute([$visitId, $userId]);
    $property = $propertyLookup->fetch(PDO::FETCH_ASSOC);
    $cancel->execute([$visitId, $userId]);
    if (!$property || $cancel->rowCount() !== 1) {
        http_response_code(409);
        echo json_encode(["error" => "Visit not found or it can no longer be cancelled"]);
        exit;
    }
    $notify = $pdo->prepare(
        "INSERT INTO notifications (user_id, property_id, notification_type, title, message)
         VALUES (?, ?, 'visit', 'Visit request cancelled', ?)"
    );
    $notify->execute([$userId, $property["property_id"], "Your visit request for " . $property["name"] . " was cancelled."]);
    echo json_encode(["success" => true, "status" => "cancelled"]);
    exit;
}

http_response_code(405);
header("Allow: GET, POST, DELETE");
echo json_encode(["error" => "Method not allowed"]);
