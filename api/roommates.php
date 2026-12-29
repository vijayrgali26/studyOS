<?php
require_once __DIR__ . "/session.php";
require_once __DIR__ . "/db.php";

header("Cache-Control: no-store");
$method = $_SERVER["REQUEST_METHOD"] ?? "GET";
if ($method !== "GET") {
    roomly_require_csrf();
}

function roommateRespond($data, $status = 200) {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function roommateInput() {
    $raw = file_get_contents("php://input");
    $data = json_decode($raw, true);
    if (is_array($data)) {
        return $data;
    }
    parse_str($raw, $data);
    return is_array($data) ? $data : [];
}

function roommateTextInput($value, $default = "") {
    if ($value === null) {
        return $default;
    }
    return is_string($value) ? trim($value) : null;
}

function roommateProfileData(array $row) {
    $row["user_id"] = (int) $row["user_id"];
    $row["budget_min"] = (float) $row["budget_min"];
    $row["budget_max"] = (float) $row["budget_max"];
    $preferences = json_decode($row["lifestyle_preferences"] ?? "[]", true);
    $row["lifestyle_preferences"] = is_array($preferences) ? $preferences : [];
    unset($row["created_at"], $row["updated_at"]);
    return $row;
}

function roommateBlocked(PDO $pdo, $first, $second) {
    $statement = $pdo->prepare(
        "SELECT 1 FROM roommate_blocks
         WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
         LIMIT 1"
    );
    $statement->execute([$first, $second, $second, $first]);
    return (bool) $statement->fetchColumn();
}

function roommateConnection(PDO $pdo, $first, $second) {
    $statement = $pdo->prepare(
        "SELECT id, requester_id, recipient_id, status
         FROM roommate_connections
         WHERE (requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?)
         ORDER BY CASE WHEN status = 'accepted' THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END,
                  id DESC LIMIT 1"
    );
    $statement->execute([$first, $second, $second, $first]);
    return $statement->fetch(PDO::FETCH_ASSOC) ?: null;
}

function roommateMatch(array $mine, array $other) {
    $earned = 0;
    $considered = 0;
    $breakdown = [];
    $add = function ($label, $weight, $compatible, $available = true) use (&$earned, &$considered, &$breakdown) {
        if (!$available) {
            $breakdown[] = ["criterion" => $label, "weight" => $weight, "status" => "not provided"];
            return;
        }
        $considered += $weight;
        $points = $compatible ? $weight : 0;
        $earned += $points;
        $breakdown[] = ["criterion" => $label, "weight" => $weight, "points" => $points, "status" => $compatible ? "match" : "different"];
    };

    $add("City", 30, mb_strtolower(trim($mine["city"])) === mb_strtolower(trim($other["city"])));
    $localityAvailable = !empty($mine["locality"]) && !empty($other["locality"]);
    $add("Locality", 10, $localityAvailable && mb_strtolower(trim($mine["locality"])) === mb_strtolower(trim($other["locality"])), $localityAvailable);

    $myMin = (float) $mine["budget_min"];
    $myMax = (float) $mine["budget_max"];
    $theirMin = (float) $other["budget_min"];
    $theirMax = (float) $other["budget_max"];
    $budgetOverlap = max(0, min($myMax, $theirMax) - max($myMin, $theirMin));
    $budgetSpan = max($myMax, $theirMax) - min($myMin, $theirMin);
    $budgetScore = $budgetSpan <= 0 ? 1 : $budgetOverlap / $budgetSpan;
    $budgetPoints = (int) round(20 * max(0, min(1, $budgetScore)));
    $considered += 20;
    $earned += $budgetPoints;
    $breakdown[] = ["criterion" => "Budget overlap", "weight" => 20, "points" => $budgetPoints, "status" => $budgetPoints === 20 ? "strong match" : ($budgetPoints > 0 ? "partial match" : "different")];

    $collegeAvailable = !empty($mine["college_workplace"]) && !empty($other["college_workplace"]);
    $add("College / workplace", 15, $collegeAvailable && mb_strtolower(trim($mine["college_workplace"])) === mb_strtolower(trim($other["college_workplace"])), $collegeAvailable);
    $sharingAvailable = $mine["sharing_preference"] !== "any" && $other["sharing_preference"] !== "any";
    $add("Sharing preference", 10, !$sharingAvailable || $mine["sharing_preference"] === $other["sharing_preference"]);
    $foodAvailable = $mine["food_preference"] !== "no_preference" && $other["food_preference"] !== "no_preference";
    $add("Food preference", 5, !$foodAvailable || $mine["food_preference"] === $other["food_preference"]);
    $sleepAvailable = $mine["sleep_schedule"] !== "flexible" && $other["sleep_schedule"] !== "flexible";
    $add("Sleeping schedule", 5, !$sleepAvailable || $mine["sleep_schedule"] === $other["sleep_schedule"]);

    $myLifestyle = array_values(array_unique($mine["lifestyle_preferences"]));
    $theirLifestyle = array_values(array_unique($other["lifestyle_preferences"]));
    $lifestyleUnion = array_unique(array_merge($myLifestyle, $theirLifestyle));
    $lifestyleAvailable = count($myLifestyle) > 0 && count($theirLifestyle) > 0;
    $lifestyleSimilarity = $lifestyleAvailable && count($lifestyleUnion)
        ? count(array_intersect($myLifestyle, $theirLifestyle)) / count($lifestyleUnion)
        : 0;
    $lifestylePoints = (int) round(5 * $lifestyleSimilarity);
    if ($lifestyleAvailable) {
        $considered += 5;
        $earned += $lifestylePoints;
    }
    $breakdown[] = [
        "criterion" => "Lifestyle preferences",
        "weight" => 5,
        "points" => $lifestyleAvailable ? $lifestylePoints : null,
        "status" => !$lifestyleAvailable ? "not provided" : ($lifestylePoints === 5 ? "strong match" : ($lifestylePoints > 0 ? "partial match" : "different"))
    ];

    return [
        "score" => $considered ? (int) round(100 * $earned / $considered) : 0,
        "points" => $earned,
        "out_of" => $considered,
        "breakdown" => $breakdown
    ];
}

$userId = (int) ($_SESSION["user"]["id"] ?? 0);
$action = is_string($_GET["action"] ?? null) ? $_GET["action"] : "";

if ($method === "GET" && $action === "profile") {
    $profileUserId = filter_var($_GET["id"] ?? null, FILTER_VALIDATE_INT);
    if (!$profileUserId || $profileUserId < 1) {
        roommateRespond(["error" => "A valid profile id is required"], 400);
    }
    if ($userId > 0 && ($profileUserId === $userId || roommateBlocked($pdo, $userId, $profileUserId))) {
        roommateRespond(["error" => "This profile is not available"], 404);
    }
    $statement = $pdo->prepare(
        "SELECT u.id AS user_id, u.name, rp.city, rp.locality, rp.budget_min, rp.budget_max,
                rp.college_workplace, rp.sharing_preference, rp.food_preference,
                rp.sleep_schedule, rp.lifestyle_preferences, rp.bio
         FROM roommate_profiles rp JOIN users u ON u.id = rp.user_id
         WHERE rp.user_id = ?"
    );
    $statement->execute([$profileUserId]);
    $profile = $statement->fetch(PDO::FETCH_ASSOC);
    if (!$profile) {
        roommateRespond(["error" => "Roommate profile not found"], 404);
    }
    roommateRespond(["profile" => roommateProfileData($profile)]);
}

if ($method !== "GET" && $method !== "POST") {
    header("Allow: GET, POST");
    roommateRespond(["error" => "Method not allowed"], 405);
}

if ($userId < 1) {
    roommateRespond(["error" => "Log in to use roommate matching"], 401);
}

if ($method === "GET" && $action === "me") {
    $statement = $pdo->prepare("SELECT * FROM roommate_profiles WHERE user_id = ?");
    $statement->execute([$userId]);
    $profile = $statement->fetch(PDO::FETCH_ASSOC);
    roommateRespond(["profile" => $profile ? roommateProfileData($profile) : null]);
}

if ($method === "GET" && $action === "discover") {
    $ownStatement = $pdo->prepare("SELECT * FROM roommate_profiles WHERE user_id = ?");
    $ownStatement->execute([$userId]);
    $own = $ownStatement->fetch(PDO::FETCH_ASSOC);
    if (!$own) {
        roommateRespond(["error" => "Create your roommate profile before browsing matches", "profile_required" => true], 409);
    }
    $own = roommateProfileData($own);
    $statement = $pdo->prepare(
        "SELECT u.id AS user_id, u.name, rp.city, rp.locality, rp.budget_min, rp.budget_max,
                rp.college_workplace, rp.sharing_preference, rp.food_preference,
                rp.sleep_schedule, rp.lifestyle_preferences, rp.bio
         FROM roommate_profiles rp JOIN users u ON u.id = rp.user_id
         WHERE rp.user_id <> ?
           AND NOT EXISTS (
             SELECT 1 FROM roommate_blocks b
             WHERE (b.blocker_id = ? AND b.blocked_id = rp.user_id)
                OR (b.blocker_id = rp.user_id AND b.blocked_id = ?)
           )
         ORDER BY rp.updated_at DESC LIMIT 200"
    );
    $statement->execute([$userId, $userId, $userId]);
    $profiles = [];
    $connectionLookup = $pdo->prepare(
        "SELECT requester_id, recipient_id, status FROM roommate_connections
         WHERE (requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?)
        ORDER BY CASE WHEN status = 'accepted' THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END,
                 id DESC LIMIT 1"
    );
    foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
        $profile = roommateProfileData($row);
        $connectionLookup->execute([$userId, $profile["user_id"], $profile["user_id"], $userId]);
        $connection = $connectionLookup->fetch(PDO::FETCH_ASSOC) ?: null;
        if ($connection && $connection["status"] === "accepted") {
            continue;
        }
        $profiles[] = [
            "profile" => $profile,
            "match" => roommateMatch($own, $profile),
            "request_status" => $connection ? $connection["status"] : null,
            "request_direction" => $connection ? ((int) $connection["requester_id"] === $userId ? "sent" : "received") : null
        ];
    }
    usort($profiles, function ($left, $right) {
        return $right["match"]["score"] <=> $left["match"]["score"];
    });
    roommateRespond(["matches" => $profiles, "algorithm" => [
        ["criterion" => "City", "weight" => 30],
        ["criterion" => "Locality", "weight" => 10],
        ["criterion" => "Budget overlap", "weight" => 20],
        ["criterion" => "College / workplace", "weight" => 15],
        ["criterion" => "Sharing preference", "weight" => 10],
        ["criterion" => "Food preference", "weight" => 5],
        ["criterion" => "Sleeping schedule", "weight" => 5],
        ["criterion" => "Lifestyle overlap", "weight" => 5]
    ]]);
}

if ($method === "GET" && $action === "connections") {
    $statement = $pdo->prepare(
        "SELECT c.id, c.requester_id, c.recipient_id, c.message, c.status, c.created_at,
                requester.name AS requester_name, recipient.name AS recipient_name,
                requester_profile.city AS requester_city, requester_profile.locality AS requester_locality,
                recipient_profile.city AS recipient_city, recipient_profile.locality AS recipient_locality
         FROM roommate_connections c
         JOIN users requester ON requester.id = c.requester_id
         JOIN users recipient ON recipient.id = c.recipient_id
         LEFT JOIN roommate_profiles requester_profile ON requester_profile.user_id = c.requester_id
         LEFT JOIN roommate_profiles recipient_profile ON recipient_profile.user_id = c.recipient_id
         WHERE (c.requester_id = ? OR c.recipient_id = ?)
           AND NOT EXISTS (
             SELECT 1 FROM roommate_blocks b
             WHERE (b.blocker_id = c.requester_id AND b.blocked_id = c.recipient_id)
                OR (b.blocker_id = c.recipient_id AND b.blocked_id = c.requester_id)
           )
         ORDER BY c.updated_at DESC LIMIT 200"
    );
    $statement->execute([$userId, $userId]);
    roommateRespond(["connections" => $statement->fetchAll(PDO::FETCH_ASSOC)]);
}

if ($method === "GET" && $action === "messages") {
    $otherId = filter_var($_GET["user_id"] ?? null, FILTER_VALIDATE_INT);
    if (!$otherId || $otherId < 1 || $otherId === $userId) {
        roommateRespond(["error" => "A valid conversation user is required"], 400);
    }
    if (roommateBlocked($pdo, $userId, $otherId)) {
        roommateRespond(["error" => "This conversation is not available"], 403);
    }
    $connection = roommateConnection($pdo, $userId, $otherId);
    if (!$connection || $connection["status"] !== "accepted") {
        roommateRespond(["error" => "Messages are available only after a connection is accepted"], 403);
    }
    $read = $pdo->prepare("UPDATE roommate_messages SET read_at = CURRENT_TIMESTAMP WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL");
    $read->execute([$otherId, $userId]);
    $statement = $pdo->prepare(
        "SELECT id, sender_id, recipient_id, body, created_at, read_at
         FROM roommate_messages
         WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
         ORDER BY created_at DESC LIMIT 100"
    );
    $statement->execute([$userId, $otherId, $otherId, $userId]);
    $messages = array_reverse($statement->fetchAll(PDO::FETCH_ASSOC));
    $name = $pdo->prepare("SELECT name FROM users WHERE id = ?");
    $name->execute([$otherId]);
    roommateRespond(["messages" => $messages, "user" => ["id" => $otherId, "name" => $name->fetchColumn()]]);
}

if ($method === "GET" && $action === "notifications") {
    $statement = $pdo->prepare(
        "SELECT n.id, n.type, n.reference_id, n.created_at, n.read_at,
                actor.id AS actor_id, actor.name AS actor_name
         FROM roommate_notifications n
         LEFT JOIN users actor ON actor.id = n.actor_id
         WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT 100"
    );
    $statement->execute([$userId]);
    roommateRespond(["notifications" => $statement->fetchAll(PDO::FETCH_ASSOC)]);
}

if ($method !== "POST") {
    roommateRespond(["error" => "Unknown roommate action"], 404);
}

$input = roommateInput();
$action = is_string($input["action"] ?? null) ? $input["action"] : "";

if ($action === "save_profile") {
    $city = roommateTextInput($input["city"] ?? null);
    $locality = roommateTextInput($input["locality"] ?? null);
    $college = roommateTextInput($input["college_workplace"] ?? null);
    $bio = roommateTextInput($input["bio"] ?? null);
    $minimum = filter_var($input["budget_min"] ?? null, FILTER_VALIDATE_FLOAT);
    $maximum = filter_var($input["budget_max"] ?? null, FILTER_VALIDATE_FLOAT);
    $sharing = $input["sharing_preference"] ?? "any";
    $food = $input["food_preference"] ?? "no_preference";
    $sleep = $input["sleep_schedule"] ?? "flexible";
    $lifestyle = $input["lifestyle_preferences"] ?? [];
    $allowedLifestyle = ["quiet", "social", "tidy", "guests_ok", "smoke_free", "pets_ok", "active"];
    if (!is_array($lifestyle) || count(array_filter($lifestyle, "is_string")) !== count($lifestyle)) {
        roommateRespond(["error" => "Choose lifestyle preferences from the available options"], 400);
    }
    $lifestyle = array_values(array_unique($lifestyle));
    if ($city === null || $locality === null || $college === null || $bio === null ||
        $city === "" || mb_strlen($city) > 100 || mb_strlen($locality) > 100 ||
        mb_strlen($college) > 180 || mb_strlen($bio) > 1000 ||
        $minimum === false || $maximum === false || $minimum < 0 || $maximum < $minimum || $maximum > 10000000 ||
        !in_array($sharing, ["any", "private_room", "shared_room"], true) ||
        !in_array($food, ["no_preference", "vegetarian", "non_vegetarian", "vegan"], true) ||
        !in_array($sleep, ["flexible", "early", "regular", "night_owl"], true) ||
        count($lifestyle) > count($allowedLifestyle) ||
        count(array_diff($lifestyle, $allowedLifestyle)) > 0) {
        roommateRespond(["error" => "Check the required location, budget and preference values"], 400);
    }
    $statement = $pdo->prepare(
        "INSERT INTO roommate_profiles
         (user_id, city, locality, budget_min, budget_max, college_workplace, sharing_preference,
          food_preference, sleep_schedule, lifestyle_preferences, bio)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE city = VALUES(city), locality = VALUES(locality),
          budget_min = VALUES(budget_min), budget_max = VALUES(budget_max),
          college_workplace = VALUES(college_workplace), sharing_preference = VALUES(sharing_preference),
          food_preference = VALUES(food_preference), sleep_schedule = VALUES(sleep_schedule),
          lifestyle_preferences = VALUES(lifestyle_preferences), bio = VALUES(bio)"
    );
    $statement->execute([
        $userId, $city, $locality === "" ? null : $locality, $minimum, $maximum,
        $college === "" ? null : $college, $sharing, $food, $sleep,
        json_encode($lifestyle), $bio === "" ? null : $bio
    ]);
    roommateRespond(["success" => true]);
}

if ($action === "request") {
    $targetId = filter_var($input["user_id"] ?? null, FILTER_VALIDATE_INT);
    $message = roommateTextInput($input["message"] ?? null);
    if (!$targetId || $targetId < 1 || $targetId === $userId || $message === null || mb_strlen($message) > 500) {
        roommateRespond(["error" => "Choose a valid profile and a message up to 500 characters"], 400);
    }
    if (roommateBlocked($pdo, $userId, $targetId)) {
        roommateRespond(["error" => "This profile is not available"], 404);
    }
    $profile = $pdo->prepare("SELECT user_id FROM roommate_profiles WHERE user_id = ?");
    $profile->execute([$userId]);
    if (!$profile->fetchColumn()) {
        roommateRespond(["error" => "Create your roommate profile before sending a request"], 409);
    }
    $profile->execute([$targetId]);
    if (!$profile->fetchColumn()) {
        roommateRespond(["error" => "Roommate profile not found"], 404);
    }
    try {
        $pdo->beginTransaction();
        $profileLock = $pdo->prepare(
            "SELECT user_id FROM roommate_profiles WHERE user_id IN (?, ?) ORDER BY user_id FOR UPDATE"
        );
        $profileLock->execute([$userId, $targetId]);
        if (count($profileLock->fetchAll(PDO::FETCH_COLUMN)) !== 2) {
            $pdo->rollBack();
            roommateRespond(["error" => "A roommate profile is no longer available"], 404);
        }
        $activeConnection = $pdo->prepare(
            "SELECT id FROM roommate_connections
             WHERE ((requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?))
               AND status IN ('pending', 'accepted') LIMIT 1 FOR UPDATE"
        );
        $activeConnection->execute([$userId, $targetId, $targetId, $userId]);
        if ($activeConnection->fetchColumn()) {
            $pdo->rollBack();
            roommateRespond(["error" => "A pending or accepted connection already exists"], 409);
        }
        $insert = $pdo->prepare(
            "INSERT INTO roommate_connections (requester_id, recipient_id, message, status)
             VALUES (?, ?, ?, 'pending')
             ON DUPLICATE KEY UPDATE message = VALUES(message), status = 'pending', updated_at = CURRENT_TIMESTAMP"
        );
        $insert->execute([$userId, $targetId, $message === "" ? null : $message]);
        $requestId = (int) $pdo->lastInsertId();
        if ($requestId < 1) {
            $lookup = $pdo->prepare("SELECT id FROM roommate_connections WHERE requester_id = ? AND recipient_id = ?");
            $lookup->execute([$userId, $targetId]);
            $requestId = (int) $lookup->fetchColumn();
        }
        $notify = $pdo->prepare(
            "INSERT INTO roommate_notifications (user_id, actor_id, type, reference_id)
             VALUES (?, ?, 'connection_request', ?)"
        );
        $notify->execute([$targetId, $userId, $requestId]);
        $pdo->commit();
        roommateRespond(["success" => true, "status" => "pending"], 201);
    } catch (PDOException $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log("Roommate connection request failed: " . $error->getMessage());
        roommateRespond(["error" => "Connection request could not be saved"], 500);
    }
}

if ($action === "respond" || $action === "cancel") {
    $connectionId = filter_var($input["connection_id"] ?? null, FILTER_VALIDATE_INT);
    $newStatus = $input["status"] ?? "";
    if (!$connectionId || ($action === "respond" && !in_array($newStatus, ["accepted", "rejected"], true))) {
        roommateRespond(["error" => "Choose a valid connection request and action"], 400);
    }
    try {
        $pdo->beginTransaction();
        $lookup = $pdo->prepare("SELECT * FROM roommate_connections WHERE id = ? FOR UPDATE");
        $lookup->execute([$connectionId]);
        $connection = $lookup->fetch(PDO::FETCH_ASSOC);
        if (!$connection || roommateBlocked($pdo, $connection["requester_id"], $connection["recipient_id"])) {
            $pdo->rollBack();
            roommateRespond(["error" => "Connection request not found"], 404);
        }
        $expectedUser = $action === "cancel" ? (int) $connection["requester_id"] : (int) $connection["recipient_id"];
        if ($expectedUser !== $userId || $connection["status"] !== "pending") {
            $pdo->rollBack();
            roommateRespond(["error" => "This pending request is not available for that action"], 409);
        }
        $finalStatus = $action === "cancel" ? "cancelled" : $newStatus;
        $update = $pdo->prepare("UPDATE roommate_connections SET status = ? WHERE id = ?");
        $update->execute([$finalStatus, $connectionId]);
        if ($finalStatus === "accepted") {
            $notify = $pdo->prepare(
                "INSERT INTO roommate_notifications (user_id, actor_id, type, reference_id)
                 VALUES (?, ?, 'connection_accepted', ?)"
            );
            $notify->execute([$connection["requester_id"], $userId, $connectionId]);
        }
        $pdo->commit();
        roommateRespond(["success" => true, "status" => $finalStatus]);
    } catch (PDOException $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log("Roommate connection update failed: " . $error->getMessage());
        roommateRespond(["error" => "Connection request could not be updated"], 500);
    }
}

if ($action === "message") {
    $targetId = filter_var($input["user_id"] ?? null, FILTER_VALIDATE_INT);
    $body = roommateTextInput($input["body"] ?? null);
    if (!$targetId || $targetId < 1 || $targetId === $userId || $body === null || $body === "" || mb_strlen($body) > 2000) {
        roommateRespond(["error" => "Write a message up to 2,000 characters"], 400);
    }
    if (roommateBlocked($pdo, $userId, $targetId)) {
        roommateRespond(["error" => "This conversation is not available"], 403);
    }
    $connection = roommateConnection($pdo, $userId, $targetId);
    if (!$connection || $connection["status"] !== "accepted") {
        roommateRespond(["error" => "You can message only an accepted connection"], 403);
    }
    try {
        $pdo->beginTransaction();
        $insert = $pdo->prepare("INSERT INTO roommate_messages (sender_id, recipient_id, body) VALUES (?, ?, ?)");
        $insert->execute([$userId, $targetId, $body]);
        $messageId = (int) $pdo->lastInsertId();
        $notify = $pdo->prepare(
            "INSERT INTO roommate_notifications (user_id, actor_id, type, reference_id)
             VALUES (?, ?, 'message', ?)"
        );
        $notify->execute([$targetId, $userId, $messageId]);
        $pdo->commit();
        roommateRespond(["success" => true, "message_id" => $messageId], 201);
    } catch (PDOException $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log("Roommate message failed: " . $error->getMessage());
        roommateRespond(["error" => "Message could not be sent"], 500);
    }
}

if ($action === "block") {
    $targetId = filter_var($input["user_id"] ?? null, FILTER_VALIDATE_INT);
    if (!$targetId || $targetId < 1 || $targetId === $userId) {
        roommateRespond(["error" => "Choose a valid user to block"], 400);
    }
    $target = $pdo->prepare("SELECT id FROM users WHERE id = ?");
    $target->execute([$targetId]);
    if (!$target->fetchColumn()) {
        roommateRespond(["error" => "User not found"], 404);
    }
    $statement = $pdo->prepare("INSERT IGNORE INTO roommate_blocks (blocker_id, blocked_id) VALUES (?, ?)");
    $statement->execute([$userId, $targetId]);
    roommateRespond(["success" => true]);
}

if ($action === "report") {
    $targetId = filter_var($input["user_id"] ?? null, FILTER_VALIDATE_INT);
    $reason = $input["reason"] ?? "";
    $details = roommateTextInput($input["details"] ?? null);
    if (!$targetId || $targetId < 1 || $targetId === $userId ||
        !in_array($reason, ["harassment", "spam", "inappropriate", "safety", "other"], true) ||
        $details === null || mb_strlen($details) > 1000) {
        roommateRespond(["error" => "Choose a valid report reason and optional details"], 400);
    }
    $target = $pdo->prepare("SELECT id FROM users WHERE id = ?");
    $target->execute([$targetId]);
    if (!$target->fetchColumn()) {
        roommateRespond(["error" => "User not found"], 404);
    }
    $statement = $pdo->prepare("INSERT INTO roommate_reports (reporter_id, reported_id, reason, details) VALUES (?, ?, ?, ?)");
    $statement->execute([$userId, $targetId, $reason, $details === "" ? null : $details]);
    roommateRespond(["success" => true], 201);
}

if ($action === "mark_notifications") {
    $statement = $pdo->prepare("UPDATE roommate_notifications SET read_at = CURRENT_TIMESTAMP WHERE user_id = ? AND read_at IS NULL");
    $statement->execute([$userId]);
    roommateRespond(["success" => true]);
}

roommateRespond(["error" => "Unknown roommate action"], 404);
