<?php
require_once __DIR__ . "/session.php";
require_once __DIR__ . "/db.php";

header("Cache-Control: no-store");
roomly_require_csrf();
$userId = (int) ($_SESSION["user"]["id"] ?? 0);
if ($userId < 1) {
    http_response_code(401);
    echo json_encode(["error" => "Log in to manage booking requests"]);
    exit;
}
$studentRole = $pdo->prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role = 'student'");
$studentRole->execute([$userId]);
if (!$studentRole->fetchColumn()) {
    http_response_code(403);
    echo json_encode(["error" => "Student role required for booking requests"]);
    exit;
}

$method = $_SERVER["REQUEST_METHOD"];
if ($method === "GET") {
    $statement = $pdo->prepare(
        "SELECT b.id, b.property_id, b.room_option_id, b.move_in_date, b.status, b.created_at,
                p.name AS property_name, p.city, p.area,
                ro.sharing_type, COALESCE(ro.monthly_rent, p.price) AS monthly_rent
         FROM bookings b
         JOIN properties p ON p.id = b.property_id
         JOIN property_room_options ro ON ro.id = b.room_option_id
         WHERE b.student_id = ?
         ORDER BY b.created_at DESC"
    );
    $statement->execute([$userId]);
    echo json_encode(["bookings" => $statement->fetchAll(PDO::FETCH_ASSOC)]);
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
    $roomOptionId = filter_var($input["room_option_id"] ?? null, FILTER_VALIDATE_INT);
    $moveInDate = trim((string) ($input["move_in_date"] ?? ""));
    $parsedDate = DateTimeImmutable::createFromFormat("!Y-m-d", $moveInDate);
    $dateErrors = DateTimeImmutable::getLastErrors();
    if (!$propertyId || !$roomOptionId || !$parsedDate ||
        ($dateErrors !== false && ($dateErrors["warning_count"] || $dateErrors["error_count"])) ||
        $parsedDate->format("Y-m-d") !== $moveInDate ||
        $parsedDate < new DateTimeImmutable("today")) {
        http_response_code(400);
        echo json_encode(["error" => "Choose a valid property, room and move-in date"]);
        exit;
    }

    try {
        $pdo->beginTransaction();
        $availability = $pdo->prepare(
            "SELECT availability_status FROM property_details WHERE property_id = ? FOR UPDATE"
        );
        $availability->execute([$propertyId]);
        if ($availability->fetchColumn() !== "available") {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["error" => "This property has not confirmed availability"]);
            exit;
        }

        $room = $pdo->prepare(
            "SELECT id, available_beds FROM property_room_options
             WHERE id = ? AND property_id = ? FOR UPDATE"
        );
        $room->execute([$roomOptionId, $propertyId]);
        $roomRecord = $room->fetch(PDO::FETCH_ASSOC);
        if (!$roomRecord) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["error" => "Room option not found"]);
            exit;
        }

        $activeRequests = $pdo->prepare(
            "SELECT COUNT(*) FROM bookings
             WHERE room_option_id = ? AND status IN ('pending', 'confirmed')"
        );
        $activeRequests->execute([$roomOptionId]);
        if ((int) $activeRequests->fetchColumn() >= (int) $roomRecord["available_beds"]) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["error" => "No unreserved beds remain for this room option"]);
            exit;
        }

        $existing = $pdo->prepare(
            "SELECT id FROM bookings
             WHERE student_id = ? AND property_id = ? AND status IN ('pending', 'confirmed')
             LIMIT 1"
        );
        $existing->execute([$userId, $propertyId]);
        if ($existing->fetchColumn()) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["error" => "You already have an active request for this property"]);
            exit;
        }

        $insert = $pdo->prepare(
            "INSERT INTO bookings (student_id, property_id, room_option_id, move_in_date)
             VALUES (?, ?, ?, ?)"
        );
        $insert->execute([$userId, $propertyId, $roomOptionId, $moveInDate]);
        $bookingId = (int) $pdo->lastInsertId();
        $propertyName = $pdo->prepare("SELECT name FROM properties WHERE id = ?");
        $propertyName->execute([$propertyId]);
        $notify = $pdo->prepare(
            "INSERT INTO notifications (user_id, property_id, notification_type, title, message)
             VALUES (?, ?, 'booking', 'Booking request sent', ?)"
        );
        $notify->execute([$userId, $propertyId, "Your booking request for " . $propertyName->fetchColumn() . " was submitted."]);
        $pdo->commit();
        http_response_code(201);
        echo json_encode(["success" => true, "booking_id" => $bookingId, "status" => "pending"]);
    } catch (PDOException $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log("Booking request failed: " . $error->getMessage());
        http_response_code(500);
        echo json_encode(["error" => "Booking request could not be saved"]);
    }
    exit;
}

if ($method === "DELETE") {
    $bookingId = filter_var($_GET["id"] ?? null, FILTER_VALIDATE_INT);
    if (!$bookingId) {
        http_response_code(400);
        echo json_encode(["error" => "A valid booking id is required"]);
        exit;
    }
    try {
        $pdo->beginTransaction();
        $lookup = $pdo->prepare(
            "SELECT room_option_id, property_id, status FROM bookings WHERE id = ? AND student_id = ? FOR UPDATE"
        );
        $lookup->execute([$bookingId, $userId]);
        $booking = $lookup->fetch(PDO::FETCH_ASSOC);
        if (!$booking) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["error" => "Booking request not found"]);
            exit;
        }
        if (!in_array($booking["status"], ["pending", "confirmed"], true)) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["error" => "This booking request can no longer be cancelled"]);
            exit;
        }
        $roomLock = $pdo->prepare("SELECT id FROM property_room_options WHERE id = ? FOR UPDATE");
        $roomLock->execute([$booking["room_option_id"]]);
        $cancel = $pdo->prepare(
            "UPDATE bookings SET status = 'cancelled' WHERE id = ? AND student_id = ?"
        );
        $cancel->execute([$bookingId, $userId]);
        $propertyName = $pdo->prepare("SELECT name FROM properties WHERE id = ?");
        $propertyName->execute([$booking["property_id"]]);
        $notify = $pdo->prepare(
            "INSERT INTO notifications (user_id, property_id, notification_type, title, message)
             VALUES (?, ?, 'booking', 'Booking request cancelled', ?)"
        );
        $notify->execute([$userId, $booking["property_id"], "Your booking request for " . $propertyName->fetchColumn() . " was cancelled."]);
        $pdo->commit();
        echo json_encode(["success" => true, "status" => "cancelled"]);
    } catch (PDOException $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log("Booking cancellation failed: " . $error->getMessage());
        http_response_code(500);
        echo json_encode(["error" => "Booking request could not be cancelled"]);
    }
    exit;
}

http_response_code(405);
header("Allow: GET, POST, DELETE");
echo json_encode(["error" => "Method not allowed"]);
