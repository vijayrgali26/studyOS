<?php
require_once __DIR__ . "/session.php";
require_once __DIR__ . "/db.php";

header("Cache-Control: no-store");

set_exception_handler(function ($error) {
    error_log("Dashboard request failed: " . $error->getMessage());
    http_response_code(500);
    echo json_encode(["error" => "Dashboard request could not be completed"]);
});

function dashboard_fail($status, $message) {
    global $pdo;
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    http_response_code($status);
    echo json_encode(["error" => $message]);
    exit;
}

function dashboard_id($value, $required = false) {
    if (($value === null || $value === "") && !$required) return 0;
    $id = filter_var($value, FILTER_VALIDATE_INT);
    if (!$id || $id < 1) dashboard_fail(400, "A valid record id is required");
    return $id;
}

function dashboard_input() {
    $raw = file_get_contents("php://input");
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        parse_str($raw, $data);
    }
    return is_array($data) ? $data : [];
}

function dashboard_amount($value, $nullable = false) {
    if ($nullable && ($value === null || $value === "")) return null;
    if (!is_numeric($value) || !is_finite((float) $value) || (float) $value < 0 || (float) $value > 99999999) {
        dashboard_fail(400, "Amounts must be valid non-negative numbers");
    }
    return round((float) $value, 2);
}

function dashboard_text($value, $max, $required = false) {
    if (!is_string($value)) dashboard_fail(400, "Invalid text value");
    $value = trim($value);
    if (($required && $value === "") || mb_strlen($value) > $max) dashboard_fail(400, "Text is required and must be under $max characters");
    return $value;
}

function dashboard_activity($pdo, $adminId, $action, $targetType, $targetId, $summary) {
    $stmt = $pdo->prepare("INSERT INTO admin_activity (admin_id, action, target_type, target_id, summary) VALUES (?, ?, ?, ?, ?)");
    $stmt->execute([$adminId, $action, $targetType, $targetId ?: null, $summary]);
}

$userId = (int) ($_SESSION["user"]["id"] ?? 0);
if ($userId < 1) dashboard_fail(401, "Log in to open your dashboard");
$roleQuery = $pdo->prepare("SELECT role FROM user_roles WHERE user_id = ? ORDER BY FIELD(role, 'admin', 'owner', 'student')");
$roleQuery->execute([$userId]);
$roles = $roleQuery->fetchAll(PDO::FETCH_COLUMN);
if (!$roles) {
    $assign = $pdo->prepare("INSERT IGNORE INTO user_roles (user_id, role) VALUES (?, 'student')");
    $assign->execute([$userId]);
    $roles = ["student"];
}
$role = in_array($_GET["role"] ?? "", $roles, true) ? $_GET["role"] : ($roles[0] ?? "student");
$method = $_SERVER["REQUEST_METHOD"] ?? "GET";

if ($method === "GET") {
    if ($role === "student") {
        $bookings = $pdo->prepare(
            "SELECT b.id, b.property_id, b.move_in_date, b.status, b.created_at, p.name AS property_name,
                    ro.sharing_type, COALESCE(ro.monthly_rent, p.price) AS monthly_rent
             FROM bookings b JOIN properties p ON p.id = b.property_id
             JOIN property_room_options ro ON ro.id = b.room_option_id
             WHERE b.student_id = ? ORDER BY b.created_at DESC"
        );
        $bookings->execute([$userId]);
        $visits = $pdo->prepare(
            "SELECT v.id, v.property_id, v.requested_at, v.message, v.status, p.name AS property_name
             FROM property_visits v JOIN properties p ON p.id = v.property_id
             WHERE v.student_id = ? ORDER BY v.requested_at DESC"
        );
        $visits->execute([$userId]);
        $reviews = $pdo->prepare(
            "SELECT r.id, r.property_id, r.rating, r.status, r.created_at, p.name AS property_name
             FROM reviews r JOIN properties p ON p.id = r.property_id
             WHERE r.student_id = ? ORDER BY r.created_at DESC"
        );
        $reviews->execute([$userId]);
        echo json_encode(["role" => $role, "bookings" => $bookings->fetchAll(PDO::FETCH_ASSOC),
            "visits" => $visits->fetchAll(PDO::FETCH_ASSOC), "reviews" => $reviews->fetchAll(PDO::FETCH_ASSOC)]);
        exit;
    }

    if ($role === "owner") {
        $properties = $pdo->prepare(
            "SELECT p.id, p.name, p.city, p.area, p.price, p.image, p.description, p.gender,
                    d.property_type, d.security_deposit, d.availability_status,
                    d.verification_status, d.moderation_status
             FROM properties p LEFT JOIN property_details d ON d.property_id = p.id
             WHERE p.owner_id = ? ORDER BY p.id DESC"
        );
        $properties->execute([$userId]);
        $items = $properties->fetchAll(PDO::FETCH_ASSOC);
        $ids = array_map("intval", array_column($items, "id"));
        $rooms = $ids ? $pdo->query(
            "SELECT ro.id, ro.property_id, ro.sharing_type, ro.monthly_rent, ro.has_ac, ro.available_beds
             FROM property_room_options ro JOIN properties p ON p.id = ro.property_id
             WHERE p.owner_id = " . $userId . " ORDER BY ro.property_id, ro.id"
        )->fetchAll(PDO::FETCH_ASSOC) : [];
        $images = $ids ? $pdo->query(
           "SELECT pg.id, pg.property_id, pg.image_url FROM property_gallery pg
            JOIN properties p ON p.id=pg.property_id WHERE p.owner_id=" . $userId . " ORDER BY pg.property_id, pg.id"
        )->fetchAll(PDO::FETCH_ASSOC) : [];
        $bookings = $pdo->prepare(
            "SELECT b.id, b.property_id, b.move_in_date, b.status, p.name AS property_name, u.name AS student_name,
                    ro.sharing_type, COALESCE(ro.monthly_rent, p.price) AS monthly_rent
             FROM bookings b JOIN properties p ON p.id = b.property_id JOIN users u ON u.id = b.student_id
             JOIN property_room_options ro ON ro.id = b.room_option_id
             WHERE p.owner_id = ? ORDER BY b.created_at DESC"
        );
        $bookings->execute([$userId]);
        $visits = $pdo->prepare(
            "SELECT v.id, v.property_id, v.requested_at, v.message, v.status, p.name AS property_name, u.name AS student_name
             FROM property_visits v JOIN properties p ON p.id = v.property_id JOIN users u ON u.id = v.student_id
             WHERE p.owner_id = ? ORDER BY v.requested_at DESC"
        );
        $visits->execute([$userId]);
        $verifications = $pdo->prepare(
            "SELECT vs.id, vs.property_id, vs.status, vs.owner_note, vs.review_note, vs.submitted_at, p.name AS property_name
             FROM verification_submissions vs JOIN properties p ON p.id = vs.property_id
             WHERE vs.owner_id = ? ORDER BY vs.submitted_at DESC"
        );
        $verifications->execute([$userId]);
        echo json_encode(["role" => $role, "properties" => $items, "rooms" => $rooms, "images" => $images,
            "bookings" => $bookings->fetchAll(PDO::FETCH_ASSOC), "visits" => $visits->fetchAll(PDO::FETCH_ASSOC),
            "verifications" => $verifications->fetchAll(PDO::FETCH_ASSOC)]);
        exit;
    }

    $stats = [
        "users" => (int) $pdo->query("SELECT COUNT(*) FROM users")->fetchColumn(),
        "properties" => (int) $pdo->query("SELECT COUNT(*) FROM properties")->fetchColumn(),
        "pending_properties" => (int) $pdo->query("SELECT COUNT(*) FROM property_details WHERE moderation_status = 'pending'")->fetchColumn(),
        "pending_verifications" => (int) $pdo->query("SELECT COUNT(*) FROM verification_submissions WHERE status = 'pending'")->fetchColumn(),
        "pending_reviews" => (int) $pdo->query("SELECT COUNT(*) FROM reviews WHERE status = 'pending'")->fetchColumn(),
        "open_reports" => (int) $pdo->query("SELECT COUNT(*) FROM moderation_reports WHERE status = 'open'")->fetchColumn(),
        "bookings" => (int) $pdo->query("SELECT COUNT(*) FROM bookings")->fetchColumn()
    ];
    $users = $pdo->query(
        "SELECT u.id, u.name, u.email, u.phone, COALESCE(um.status, 'active') AS status,
                GROUP_CONCAT(ur.role ORDER BY ur.role SEPARATOR ',') AS roles
         FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN user_moderation um ON um.user_id = u.id
         GROUP BY u.id ORDER BY u.id DESC LIMIT 100"
    )->fetchAll(PDO::FETCH_ASSOC);
    $properties = $pdo->query(
        "SELECT p.id, p.name, p.city, p.area, p.owner_id, u.name AS owner_name,
                COALESCE(d.moderation_status, 'approved') AS moderation_status, d.verification_status
         FROM properties p LEFT JOIN users u ON u.id = p.owner_id
         LEFT JOIN property_details d ON d.property_id = p.id ORDER BY p.id DESC LIMIT 100"
    )->fetchAll(PDO::FETCH_ASSOC);
    $reviews = $pdo->query(
        "SELECT r.id, r.property_id, r.rating, r.body, r.status, p.name AS property_name, u.name AS student_name
         FROM reviews r JOIN properties p ON p.id = r.property_id JOIN users u ON u.id = r.student_id
         ORDER BY r.created_at DESC LIMIT 100"
    )->fetchAll(PDO::FETCH_ASSOC);
    $verifications = $pdo->query(
        "SELECT vs.id, vs.property_id, vs.owner_id, vs.status, vs.owner_note, vs.submitted_at,
                p.name AS property_name, u.name AS owner_name
         FROM verification_submissions vs JOIN properties p ON p.id = vs.property_id
         JOIN users u ON u.id = vs.owner_id ORDER BY vs.submitted_at DESC LIMIT 100"
    )->fetchAll(PDO::FETCH_ASSOC);
    $documents = $pdo->query(
        "SELECT vd.submission_id, vd.document_type, vd.document_reference
         FROM verification_documents vd JOIN verification_submissions vs ON vs.id = vd.submission_id
         ORDER BY vd.id"
    )->fetchAll(PDO::FETCH_ASSOC);
    $bookings = $pdo->query(
        "SELECT b.id, b.status, b.move_in_date, p.name AS property_name, u.name AS student_name, p.owner_id
         FROM bookings b JOIN properties p ON p.id = b.property_id JOIN users u ON u.id = b.student_id
         ORDER BY b.created_at DESC LIMIT 100"
    )->fetchAll(PDO::FETCH_ASSOC);
    $reports = $pdo->query(
        "SELECT mr.id, mr.target_type, mr.target_id, mr.reason, mr.status, mr.admin_note, mr.created_at, u.name AS reporter_name
         FROM moderation_reports mr JOIN users u ON u.id = mr.reporter_id
         ORDER BY mr.created_at DESC LIMIT 100"
    )->fetchAll(PDO::FETCH_ASSOC);
    $activity = $pdo->query(
        "SELECT aa.action, aa.target_type, aa.target_id, aa.summary, aa.created_at, u.name AS admin_name
         FROM admin_activity aa JOIN users u ON u.id = aa.admin_id ORDER BY aa.created_at DESC LIMIT 40"
    )->fetchAll(PDO::FETCH_ASSOC);
    echo json_encode(["role" => $role, "stats" => $stats, "users" => $users, "properties" => $properties,
        "reviews" => $reviews, "verifications" => $verifications, "documents" => $documents,
        "bookings" => $bookings, "reports" => $reports, "activity" => $activity]);
    exit;
}

roomly_require_csrf();
if ($method !== "POST" && $method !== "PATCH" && $method !== "DELETE") {
    header("Allow: GET, POST, PATCH, DELETE");
    dashboard_fail(405, "Method not allowed");
}
$input = dashboard_input();
$action = $input["action"] ?? "";
if (!is_string($action)) dashboard_fail(400, "An action is required");

if ($action === "create_report" && $method === "POST") {
    $targetType = $input["target_type"] ?? "";
    $targetId = dashboard_id($input["target_id"] ?? null, true);
    $reason = dashboard_text($input["reason"] ?? "", 1000, true);
    if (!$targetId || !in_array($targetType, ["user", "property", "review", "booking"], true) || mb_strlen($reason) < 5) {
        dashboard_fail(400, "Choose a valid record and enter a reason of at least five characters");
    }
    $lookup = [
        "user" => "SELECT id FROM users WHERE id = ?",
        "property" => "SELECT id FROM properties WHERE id = ?",
        "review" => "SELECT id FROM reviews WHERE id = ?",
        "booking" => "SELECT id FROM bookings WHERE id = ?"
    ];
    $check = $pdo->prepare($lookup[$targetType]);
    $check->execute([$targetId]);
    if (!$check->fetchColumn()) dashboard_fail(404, "Reported record not found");
    $save = $pdo->prepare("INSERT INTO moderation_reports (reporter_id, target_type, target_id, reason) VALUES (?, ?, ?, ?)");
    $save->execute([$userId, $targetType, $targetId, $reason]);
    http_response_code(201);
    echo json_encode(["success" => true, "report_id" => (int) $pdo->lastInsertId()]);
    exit;
}

if ($role === "owner") {
    if ($action === "save_property" && $method === "POST") {
        $id = dashboard_id($input["id"] ?? null);
        $name = dashboard_text($input["name"] ?? "", 150, true);
        $city = dashboard_text($input["city"] ?? "", 100, true);
        $area = dashboard_text($input["area"] ?? "", 100);
        $gender = $input["gender"] ?? "";
        if (!in_array($gender, ["Boys", "Girls", "Co-living"], true)) dashboard_fail(400, "Choose a valid accommodation audience");
        $price = dashboard_amount($input["price"] ?? null);
        $image = dashboard_text($input["image"] ?? "", 500, true);
        if (!filter_var($image, FILTER_VALIDATE_URL) || !in_array(strtolower((string) parse_url($image, PHP_URL_SCHEME)), ["http", "https"], true)) {
            dashboard_fail(400, "Enter a valid http(s) property image URL");
        }
        $description = dashboard_text($input["description"] ?? "", 5000);
        $deposit = dashboard_amount($input["security_deposit"] ?? null, true);
        $availability = $input["availability_status"] ?? "unknown";
        $propertyType = $input["property_type"] ?? "other";
        if (!in_array($availability, ["available", "full", "unknown"], true) ||
            !in_array($propertyType, ["pg", "hostel", "co_living", "other"], true)) dashboard_fail(400, "Invalid property details");
        $pdo->beginTransaction();
        try {
            if ($id) {
                $check = $pdo->prepare("SELECT id FROM properties WHERE id = ? AND owner_id = ? FOR UPDATE");
                $check->execute([$id, $userId]);
                if (!$check->fetchColumn()) {
                    $pdo->rollBack();
                    dashboard_fail(404, "Property not found in your listings");
                }
                $save = $pdo->prepare("UPDATE properties SET name=?, city=?, area=?, price=?, gender=?, image=?, description=? WHERE id=? AND owner_id=?");
                $save->execute([$name, $city, $area ?: null, $price, $gender, $image, $description, $id, $userId]);
                $detail = $pdo->prepare(
                    "INSERT INTO property_details (property_id, property_type, security_deposit, availability_status)
                     VALUES (?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE property_type=VALUES(property_type),
                       security_deposit=VALUES(security_deposit), availability_status=VALUES(availability_status)"
                );
                $detail->execute([$id, $propertyType, $deposit, $availability]);
                $gallery = $pdo->prepare(
                    "INSERT INTO property_gallery (property_id, image_url)
                     SELECT ?, ? WHERE NOT EXISTS (
                       SELECT 1 FROM property_gallery WHERE property_id=? AND image_url=?
                     )"
                );
                $gallery->execute([$id, $image, $id, $image]);
            } else {
                $save = $pdo->prepare("INSERT INTO properties (name, city, area, price, gender, image, description, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
                $save->execute([$name, $city, $area ?: null, $price, $gender, $image, $description, $userId]);
                $id = (int) $pdo->lastInsertId();
                $detail = $pdo->prepare("INSERT INTO property_details (property_id, property_type, security_deposit, availability_status, verification_status, moderation_status, created_at) VALUES (?, ?, ?, ?, 'unverified', 'pending', NOW())");
                $detail->execute([$id, $propertyType, $deposit, $availability]);
                $gallery = $pdo->prepare("INSERT INTO property_gallery (property_id, image_url) VALUES (?, ?)");
                $gallery->execute([$id, $image]);
            }
            $pdo->commit();
            echo json_encode(["success" => true, "property_id" => $id]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
        exit;
    }
    if ($action === "save_room" && $method === "POST") {
        $propertyId = dashboard_id($input["property_id"] ?? null, true);
        $roomId = dashboard_id($input["id"] ?? null);
        $sharing = $input["sharing_type"] ?? "";
        if (!$propertyId || !in_array($sharing, ["single", "double", "triple", "dormitory"], true)) dashboard_fail(400, "Choose a property and valid room type");
        $ownerCheck = $pdo->prepare("SELECT id FROM properties WHERE id=? AND owner_id=?");
        $ownerCheck->execute([$propertyId, $userId]);
        if (!$ownerCheck->fetchColumn()) dashboard_fail(404, "Property not found in your listings");
        $rent = dashboard_amount($input["monthly_rent"] ?? null, true);
        $beds = filter_var($input["available_beds"] ?? 0, FILTER_VALIDATE_INT);
        if ($beds === false || $beds < 0 || $beds > 5000) dashboard_fail(400, "Available beds must be between 0 and 5,000");
        $ac = in_array($input["has_ac"] ?? "", ["1", 1, true, "true"], true) ? 1 :
            (in_array($input["has_ac"] ?? "", ["0", 0, false, "false"], true) ? 0 : null);
        if (array_key_exists("has_ac", $input) && !in_array($input["has_ac"], ["", "0", "1", 0, 1, false, true, "false", "true"], true)) {
            dashboard_fail(400, "Invalid AC option");
        }
        if ($roomId) {
            $pdo->beginTransaction();
            try {
                $lock = $pdo->prepare(
                    "SELECT ro.id FROM property_room_options ro JOIN properties p ON p.id=ro.property_id
                     WHERE ro.id=? AND ro.property_id=? AND p.owner_id=? FOR UPDATE"
                );
                $lock->execute([$roomId, $propertyId, $userId]);
                if (!$lock->fetchColumn()) dashboard_fail(404, "Room option not found in your listings");
                $active = $pdo->prepare("SELECT COUNT(*) FROM bookings WHERE room_option_id=? AND status IN ('pending','confirmed')");
                $active->execute([$roomId]);
                if ($beds < (int) $active->fetchColumn()) dashboard_fail(409, "Available beds cannot be lower than pending or confirmed booking requests");
                $save = $pdo->prepare("UPDATE property_room_options SET sharing_type=?, monthly_rent=?, has_ac=?, available_beds=? WHERE id=? AND property_id=?");
                $save->execute([$sharing, $rent, $ac, $beds, $roomId, $propertyId]);
                $pdo->commit();
            } catch (Throwable $error) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $error;
            }
        } else {
            $save = $pdo->prepare("INSERT INTO property_room_options (property_id, sharing_type, monthly_rent, has_ac, available_beds) VALUES (?, ?, ?, ?, ?)");
            $save->execute([$propertyId, $sharing, $rent, $ac, $beds]);
        }
        echo json_encode(["success" => true]);
        exit;
    }
    if ($action === "add_image" && $method === "POST") {
        $propertyId = dashboard_id($input["property_id"] ?? null, true);
        $url = dashboard_text($input["image_url"] ?? "", 500, true);
        if (!$propertyId || !filter_var($url, FILTER_VALIDATE_URL) ||
            !in_array(strtolower((string) parse_url($url, PHP_URL_SCHEME)), ["http", "https"], true)) dashboard_fail(400, "Enter a valid image URL");
        $insert = $pdo->prepare("INSERT INTO property_gallery (property_id, image_url) SELECT id, ? FROM properties WHERE id=? AND owner_id=?");
        $insert->execute([$url, $propertyId, $userId]);
        if (!$insert->rowCount()) dashboard_fail(404, "Property not found in your listings");
        echo json_encode(["success" => true]);
        exit;
    }
    if ($action === "remove_image" && $method === "POST") {
        $imageId = dashboard_id($input["image_id"] ?? null, true);
        $remove = $pdo->prepare(
            "DELETE pg FROM property_gallery pg JOIN properties p ON p.id=pg.property_id
             WHERE pg.id=? AND p.owner_id=? AND pg.image_url<>p.image"
        );
        $remove->execute([$imageId, $userId]);
        if (!$remove->rowCount()) dashboard_fail(404, "Image not found or the cover image cannot be removed");
        echo json_encode(["success" => true]);
        exit;
    }
    if ($action === "submit_verification" && $method === "POST") {
        $propertyId = dashboard_id($input["property_id"] ?? null, true);
        $note = dashboard_text($input["owner_note"] ?? "", 1000);
        $docs = $input["documents"] ?? [];
        if (!$propertyId || !is_array($docs) || count($docs) < 1 || count($docs) > 10) dashboard_fail(400, "Add between 1 and 10 document references");
        foreach ($docs as $doc) {
            if (!is_array($doc)) dashboard_fail(400, "Invalid document reference");
            $type = dashboard_text($doc["type"] ?? "", 80, true);
            $reference = dashboard_text($doc["reference"] ?? "", 1000, true);
            $scheme = strtolower((string) parse_url($reference, PHP_URL_SCHEME));
            if ((filter_var($reference, FILTER_VALIDATE_URL) && !in_array($scheme, ["http", "https"], true)) ||
                (!filter_var($reference, FILTER_VALIDATE_URL) &&
                 !preg_match('/^[A-Za-z0-9][A-Za-z0-9._\\/-]{2,999}$/', $reference))) {
                dashboard_fail(400, "Document references must be http(s) URLs or safe reference identifiers");
            }
            $validated[] = [$type, $reference];
        }
        $pdo->beginTransaction();
        try {
            $owned = $pdo->prepare("SELECT id FROM properties WHERE id=? AND owner_id=? FOR UPDATE");
            $owned->execute([$propertyId, $userId]);
            if (!$owned->fetchColumn()) {
                $pdo->rollBack();
                dashboard_fail(404, "Property not found in your listings");
            }
            $insert = $pdo->prepare("INSERT INTO verification_submissions (property_id, owner_id, status, owner_note) VALUES (?, ?, 'pending', ?)");
            $insert->execute([$propertyId, $userId, $note ?: null]);
            $submissionId = (int) $pdo->lastInsertId();
            $document = $pdo->prepare("INSERT INTO verification_documents (submission_id, document_type, document_reference) VALUES (?, ?, ?)");
            foreach ($validated as [$type, $reference]) $document->execute([$submissionId, $type, $reference]);
            $pdo->prepare("UPDATE property_details SET verification_status='pending' WHERE property_id=?")->execute([$propertyId]);
            $pdo->commit();
            echo json_encode(["success" => true, "submission_id" => $submissionId]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
        exit;
    }
    if ($action === "update_request" && $method === "POST") {
        $type = $input["type"] ?? "";
        $id = dashboard_id($input["id"] ?? null, true);
        $status = $input["status"] ?? "";
        if (!$id || !in_array($type, ["booking", "visit"], true)) dashboard_fail(400, "Invalid request");
        $allowed = $type === "booking" ? ["confirmed", "rejected", "completed"] : ["scheduled", "declined", "completed"];
        if (!in_array($status, $allowed, true)) dashboard_fail(400, "Invalid request status");
        $table = $type === "booking" ? "bookings" : "property_visits";
        $recipient = $pdo->prepare(
            "SELECT r.student_id, r.property_id, p.name AS property_name
             FROM $table r JOIN properties p ON p.id = r.property_id
             WHERE r.id = ? AND p.owner_id = ?"
        );
        $recipient->execute([$id, $userId]);
        $request = $recipient->fetch(PDO::FETCH_ASSOC);
        if (!$request) dashboard_fail(404, "Request not found or no longer actionable");
        $update = $pdo->prepare("UPDATE $table r JOIN properties p ON p.id=r.property_id SET r.status=? WHERE r.id=? AND p.owner_id=? AND r.status IN ('pending','confirmed','scheduled')");
        $update->execute([$status, $id, $userId]);
        if ($update->rowCount() !== 1) dashboard_fail(404, "Request not found or no longer actionable");
        $notify = $pdo->prepare(
            "INSERT INTO notifications (user_id, property_id, notification_type, title, message)
             VALUES (?, ?, ?, ?, ?)"
        );
        $title = ucfirst($type) . " request " . ucfirst($status);
        $message = "Your " . $type . " request for " . $request["property_name"] . " was " . $status . ".";
        $notify->execute([$request["student_id"], $request["property_id"], $type, $title, $message]);
        echo json_encode(["success" => true]);
        exit;
    }
    dashboard_fail(400, "Unsupported owner dashboard action");
}

if ($role !== "admin") dashboard_fail(403, "This action requires an administrator role");
if ($method !== "POST") dashboard_fail(405, "Administrator updates require POST");
$targetId = dashboard_id($input["id"] ?? null);
$status = $input["status"] ?? "";
$note = dashboard_text($input["note"] ?? "", 1000);
$pdo->beginTransaction();
try {
    if ($action === "set_user_status" && $targetId && in_array($status, ["active", "suspended"], true)) {
        if ($targetId === $userId) dashboard_fail(400, "You cannot suspend your own account");
        $check = $pdo->prepare("SELECT id FROM users WHERE id=? FOR UPDATE");
        $check->execute([$targetId]);
        if (!$check->fetchColumn()) dashboard_fail(404, "User not found");
        $save = $pdo->prepare("INSERT INTO user_moderation (user_id, status, note, updated_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE status=VALUES(status), note=VALUES(note), updated_by=VALUES(updated_by)");
        $save->execute([$targetId, $status, $note ?: null, $userId]);
        dashboard_activity($pdo, $userId, "user_" . $status, "user", $targetId, "User #$targetId marked $status");
    } elseif ($action === "assign_role" && $targetId) {
        $newRole = $input["role"] ?? "";
        if (!in_array($newRole, ["student", "owner", "admin"], true)) dashboard_fail(400, "Invalid role");
        $check = $pdo->prepare("SELECT id FROM users WHERE id=?");
        $check->execute([$targetId]);
        if (!$check->fetchColumn()) dashboard_fail(404, "User not found");
        $save = $pdo->prepare("INSERT IGNORE INTO user_roles (user_id, role) VALUES (?, ?)");
        $save->execute([$targetId, $newRole]);
        dashboard_activity($pdo, $userId, "role_assigned", "user", $targetId, "Assigned $newRole role to user #$targetId");
    } elseif ($action === "moderate_property" && $targetId && in_array($status, ["approved", "rejected", "suspended"], true)) {
        $exists = $pdo->prepare("SELECT id FROM properties WHERE id=?");
        $exists->execute([$targetId]);
        if (!$exists->fetchColumn()) dashboard_fail(404, "Property not found");
        $save = $pdo->prepare("INSERT INTO property_details (property_id, moderation_status, moderation_note) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE moderation_status=VALUES(moderation_status), moderation_note=VALUES(moderation_note)");
        $save->execute([$targetId, $status, $note ?: null]);
        dashboard_activity($pdo, $userId, "property_" . $status, "property", $targetId, "Property #$targetId marked $status");
    } elseif ($action === "moderate_review" && $targetId && in_array($status, ["approved", "rejected"], true)) {
        $save = $pdo->prepare("UPDATE reviews SET status=? WHERE id=?");
        $save->execute([$status, $targetId]);
        if (!$save->rowCount()) dashboard_fail(404, "Review not found");
        dashboard_activity($pdo, $userId, "review_" . $status, "review", $targetId, "Review #$targetId marked $status");
    } elseif ($action === "review_verification" && $targetId && in_array($status, ["approved", "rejected"], true)) {
        $submission = $pdo->prepare("SELECT property_id FROM verification_submissions WHERE id=? AND status='pending' FOR UPDATE");
        $submission->execute([$targetId]);
        $propertyId = $submission->fetchColumn();
        if (!$propertyId) dashboard_fail(404, "Pending verification submission not found");
        $save = $pdo->prepare("UPDATE verification_submissions SET status=?, reviewer_id=?, review_note=?, reviewed_at=NOW() WHERE id=?");
        $save->execute([$status, $userId, $note ?: null, $targetId]);
        $pdo->prepare("UPDATE property_details SET verification_status=? WHERE property_id=?")->execute([$status === "approved" ? "verified" : "rejected", $propertyId]);
        dashboard_activity($pdo, $userId, "verification_" . $status, "verification", $targetId, "Verification #$targetId marked $status");
    } elseif ($action === "moderate_booking" && $targetId && in_array($status, ["confirmed", "rejected", "completed"], true)) {
        $booking = $pdo->prepare(
            "SELECT b.student_id, b.property_id, p.name AS property_name
             FROM bookings b JOIN properties p ON p.id = b.property_id
             WHERE b.id = ? FOR UPDATE"
        );
        $booking->execute([$targetId]);
        $bookingRecord = $booking->fetch(PDO::FETCH_ASSOC);
        if (!$bookingRecord) dashboard_fail(404, "Booking not found or no longer actionable");
        $save = $pdo->prepare("UPDATE bookings SET status=? WHERE id=? AND status IN ('pending','confirmed')");
        $save->execute([$status, $targetId]);
        if (!$save->rowCount()) dashboard_fail(404, "Booking not found or no longer actionable");
        $notify = $pdo->prepare(
            "INSERT INTO notifications (user_id, property_id, notification_type, title, message)
             VALUES (?, ?, 'booking', ?, ?)"
        );
        $notify->execute([
            $bookingRecord["student_id"],
            $bookingRecord["property_id"],
            "Booking request " . ucfirst($status),
            "Your booking request for " . $bookingRecord["property_name"] . " was " . $status . "."
        ]);
        dashboard_activity($pdo, $userId, "booking_" . $status, "booking", $targetId, "Booking #$targetId marked $status");
    } elseif ($action === "review_report" && $targetId && in_array($status, ["reviewed", "dismissed", "actioned"], true)) {
        $save = $pdo->prepare("UPDATE moderation_reports SET status=?, admin_note=?, reviewed_by=?, reviewed_at=NOW() WHERE id=? AND status='open'");
        $save->execute([$status, $note ?: null, $userId, $targetId]);
        if (!$save->rowCount()) dashboard_fail(404, "Open report not found");
        dashboard_activity($pdo, $userId, "report_" . $status, "report", $targetId, "Report #$targetId marked $status");
    } else {
        dashboard_fail(400, "Unsupported administrator action");
    }
    $pdo->commit();
    echo json_encode(["success" => true]);
} catch (Throwable $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    throw $error;
}
