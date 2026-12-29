<?php
require_once __DIR__ . "/session.php";
require_once __DIR__ . "/db.php";

$id = (int) ($_GET["id"] ?? 0);
if ($id < 1) {
    http_response_code(400);
    echo json_encode(["error" => "A valid property id is required"]);
    exit;
}

$statement = $pdo->prepare("SELECT * FROM properties WHERE id = ?");
$statement->execute([$id]);
$property = $statement->fetch(PDO::FETCH_ASSOC);
if (!$property) {
    http_response_code(404);
    echo json_encode(["error" => "Property not found"]);
    exit;
}
$moderation = $pdo->prepare(
    "SELECT COALESCE(d.moderation_status, 'approved') AS moderation_status
     FROM properties p LEFT JOIN property_details d ON d.property_id = p.id WHERE p.id = ?"
);
$moderation->execute([$id]);
$moderationStatus = $moderation->fetchColumn();
$roleQuery = $pdo->prepare("SELECT role FROM user_roles WHERE user_id = ?");
$viewerId = (int) ($_SESSION["user"]["id"] ?? 0);
$roleQuery->execute([$viewerId]);
$viewerRoles = $roleQuery->fetchAll(PDO::FETCH_COLUMN);
if ($moderationStatus !== "approved" &&
    !in_array("admin", $viewerRoles, true) &&
    ($viewerId < 1 || (int) ($property["owner_id"] ?? 0) !== $viewerId)) {
    http_response_code(404);
    echo json_encode(["error" => "Property not found"]);
    exit;
}

$details = $pdo->prepare(
    "SELECT property_type, security_deposit, furnished_status, food_available, ac_available,
            availability_status, full_address, landmark, latitude, longitude,
            verification_status
     FROM property_details WHERE property_id = ?"
);
$details->execute([$id]);
$property = array_merge($property, $details->fetch(PDO::FETCH_ASSOC) ?: []);

$rooms = $pdo->prepare(
    "SELECT ro.id, ro.sharing_type, ro.monthly_rent, ro.has_ac,
            GREATEST(ro.available_beds - COUNT(b.id), 0) AS available_beds
     FROM property_room_options ro
     LEFT JOIN bookings b
       ON b.room_option_id = ro.id AND b.status IN ('pending', 'confirmed')
     WHERE ro.property_id = ?
     GROUP BY ro.id, ro.sharing_type, ro.monthly_rent, ro.has_ac, ro.available_beds
     ORDER BY ro.monthly_rent IS NULL, ro.monthly_rent ASC"
);
$rooms->execute([$id]);
$property["room_options"] = $rooms->fetchAll(PDO::FETCH_ASSOC);

$userId = (int) ($_SESSION["user"]["id"] ?? 0);
$property["my_review"] = null;
if ($userId > 0) {
    $myReview = $pdo->prepare(
        "SELECT rating, status FROM reviews WHERE property_id = ? AND student_id = ?"
    );
    $myReview->execute([$id, $userId]);
    $property["my_review"] = $myReview->fetch(PDO::FETCH_ASSOC) ?: null;
}

$amenities = $pdo->prepare(
    "SELECT a.name FROM amenities a
     JOIN property_amenities pa ON pa.amenity_id = a.id
     WHERE pa.property_id = ?
     ORDER BY a.name"
);
$amenities->execute([$id]);
$property["amenities"] = array_column($amenities->fetchAll(PDO::FETCH_ASSOC), "name");

$gallery = $pdo->prepare("SELECT image_url FROM property_gallery WHERE property_id = ? ORDER BY id");
$gallery->execute([$id]);
$images = array_column($gallery->fetchAll(PDO::FETCH_ASSOC), "image_url");
$property["gallery"] = $images ?: [$property["image"]];

echo json_encode($property);
