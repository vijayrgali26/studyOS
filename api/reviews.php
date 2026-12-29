<?php
require_once __DIR__ . "/session.php";
require_once __DIR__ . "/db.php";

roomly_require_csrf();

$method = $_SERVER["REQUEST_METHOD"];
if ($method === "GET") {
    $propertyId = filter_var($_GET["property_id"] ?? null, FILTER_VALIDATE_INT);
    if (!$propertyId) {
        http_response_code(400);
        echo json_encode(["error" => "A valid property id is required"]);
        exit;
    }
    $statement = $pdo->prepare(
        "SELECT r.rating, r.body, r.created_at,
                SUBSTRING_INDEX(u.name, ' ', 1) AS reviewer_name
         FROM reviews r
         JOIN users u ON u.id = r.student_id
         WHERE r.property_id = ? AND r.status = 'approved'
         ORDER BY r.created_at DESC
         LIMIT 50"
    );
    $statement->execute([$propertyId]);
    $reviews = $statement->fetchAll(PDO::FETCH_ASSOC);
    $summary = $pdo->prepare(
        "SELECT COUNT(*) AS review_count, AVG(rating) AS average_rating
         FROM reviews WHERE property_id = ? AND status = 'approved'"
    );
    $summary->execute([$propertyId]);
    echo json_encode([
        "reviews" => $reviews,
        "summary" => $summary->fetch(PDO::FETCH_ASSOC)
    ]);
    exit;
}

if ($method !== "POST") {
    http_response_code(405);
    header("Allow: GET, POST");
    echo json_encode(["error" => "Method not allowed"]);
    exit;
}

$userId = (int) ($_SESSION["user"]["id"] ?? 0);
if ($userId < 1) {
    http_response_code(401);
    echo json_encode(["error" => "Log in to submit a review"]);
    exit;
}
$studentRole = $pdo->prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role = 'student'");
$studentRole->execute([$userId]);
if (!$studentRole->fetchColumn()) {
    http_response_code(403);
    echo json_encode(["error" => "Student role required to submit reviews"]);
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
$propertyId = filter_var($input["property_id"] ?? null, FILTER_VALIDATE_INT);
$rating = filter_var($input["rating"] ?? null, FILTER_VALIDATE_INT);
$body = trim((string) ($input["body"] ?? ""));
if (!$propertyId || !$rating || $rating < 1 || $rating > 5 ||
    mb_strlen($body) < 20 || mb_strlen($body) > 2000) {
    http_response_code(400);
    echo json_encode(["error" => "Choose a rating and write a review between 20 and 2,000 characters"]);
    exit;
}

$property = $pdo->prepare("SELECT id FROM properties WHERE id = ?");
$property->execute([$propertyId]);
if (!$property->fetchColumn()) {
    http_response_code(404);
    echo json_encode(["error" => "Property not found"]);
    exit;
}
try {
    $insert = $pdo->prepare(
        "INSERT INTO reviews (student_id, property_id, rating, body)
         VALUES (?, ?, ?, ?)"
    );
    $insert->execute([$userId, $propertyId, $rating, $body]);
    http_response_code(201);
    echo json_encode(["success" => true, "status" => "pending"]);
} catch (PDOException $error) {
    if ($error->getCode() === "23000") {
        http_response_code(409);
        echo json_encode(["error" => "You have already reviewed this property"]);
        exit;
    }
    error_log("Review submission failed: " . $error->getMessage());
    http_response_code(500);
    echo json_encode(["error" => "Review could not be saved"]);
}
