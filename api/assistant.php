<?php
require_once __DIR__ . "/db.php";

function assistantAmount($amount, $suffix) {
    $amount = (float) str_replace(",", "", $amount);
    if (strtolower((string) $suffix) === "k" || strtolower((string) $suffix) === "thousand") {
        $amount *= 1000;
    }
    return $amount;
}

if (($_SERVER["REQUEST_METHOD"] ?? "GET") === "GET") {
    $locations = $pdo->query(
        "SELECT DISTINCT location FROM (
           SELECT city AS location FROM properties
           UNION
           SELECT area AS location FROM properties WHERE area IS NOT NULL AND area <> ''
         ) available_locations
         WHERE location IS NOT NULL AND location <> ''
         ORDER BY location"
    )->fetchAll(PDO::FETCH_COLUMN);
    echo json_encode(["locations" => $locations]);
    exit;
}
if (($_SERVER["REQUEST_METHOD"] ?? "") !== "POST") {
    http_response_code(405);
    header("Allow: GET, POST");
    echo json_encode(["error" => "Method not allowed"]);
    exit;
}

$input = json_decode(file_get_contents("php://input"), true);
if (!is_array($input)) {
    http_response_code(400);
    echo json_encode(["error" => "Send your preferences as JSON"]);
    exit;
}
$message = trim((string) ($input["message"] ?? ""));
if (mb_strlen($message) > 1000) {
    http_response_code(400);
    echo json_encode(["error" => "Please keep your request under 1,000 characters"]);
    exit;
}
$preferences = is_array($input["preferences"] ?? null) ? $input["preferences"] : [];
$location = trim((string) ($preferences["location"] ?? ""));
$maxBudget = $preferences["max_budget"] ?? "";
$minBudget = $preferences["min_budget"] ?? "";

if ($maxBudget === "" && preg_match('/\bunder\s*₹?\s*([0-9][0-9,]*)/iu', $message, $budgetMatch)) {
    $maxBudget = (float) str_replace(",", "", $budgetMatch[1]);
}

if ($maxBudget === "" && preg_match(
    '/\b(?:under|below|upto|up to|max(?:imum)?|budget(?:\s+of)?|around)\s*₹?\s*([\d,]+(?:\.\d+)?)(?:\s*(k|thousand))?\b/i',
    $message,
    $budgetMatch
)) {
    $maxBudget = assistantAmount($budgetMatch[1], $budgetMatch[2] ?? "");
}
if ($maxBudget === "" && preg_match('/\b(?:under|below|upto|max(?:imum)?|budget(?:\s+of)?|around)\s*₹?\s*([\d,]+)(?:\s*(k|thousand))?\b/i', $message, $budgetMatch)) {
    $maxBudget = assistantAmount($budgetMatch[1], $budgetMatch[2] ?? "");
}
if (($minBudget === "" || $maxBudget === "") && preg_match(
    '/\bbetween\s*₹?\s*([\d,]+(?:\.\d+)?)\s*(k|thousand)?\s*(?:and|to|-)\s*₹?\s*([\d,]+(?:\.\d+)?)\s*(k|thousand)?\b/i',
    $message,
    $rangeMatch
)) {
    $minBudget = assistantAmount($rangeMatch[1], $rangeMatch[2] ?? "");
    $maxBudget = assistantAmount($rangeMatch[3], $rangeMatch[4] ?? "");
}

if ($location === "" && $message !== "") {
    $knownLocations = $pdo->query(
        "SELECT DISTINCT location FROM (
           SELECT city AS location FROM properties
           UNION
           SELECT area AS location FROM properties WHERE area IS NOT NULL AND area <> ''
         ) known_locations
         WHERE location IS NOT NULL AND location <> ''
         ORDER BY CHAR_LENGTH(location) DESC"
    )->fetchAll(PDO::FETCH_COLUMN);
    foreach ($knownLocations as $knownLocation) {
        if (preg_match('/(?<![\pL\pN])' . preg_quote($knownLocation, '/') . '(?![\pL\pN])/iu', $message)) {
            $location = $knownLocation;
            break;
        }
    }
    if ($location === "" && preg_match_all('/\b(?:in|near|around)\s+([\pL][\pL\pN-]*)/iu', $message, $locationMatches)) {
        foreach ($locationMatches[1] as $candidate) {
            $candidate = trim($candidate);
            if (!in_array(strtolower($candidate), ["a", "an", "the", "my", "your", "need", "searching", "looking"], true)) {
                $location = $candidate;
                break;
            }
        }
    }
}

$gender = trim((string) ($preferences["gender"] ?? ""));
if ($gender === "") {
    if (preg_match('/\b(girls?|women|female)\b/i', $message)) {
        $gender = "Girls";
    } elseif (preg_match('/\b(boys?|men|male)\b/i', $message)) {
        $gender = "Boys";
    } elseif (preg_match('/\b(co[\s-]?living|mixed)\b/i', $message)) {
        $gender = "Co-living";
    }
}
if (!in_array($gender, ["", "Boys", "Girls", "Co-living"], true)) {
    http_response_code(400);
    echo json_encode(["error" => "Choose a valid accommodation preference"]);
    exit;
}

$foodPreference = (string) ($preferences["food"] ?? "");
$food = in_array($foodPreference, ["0", "1"], true) ? (int) $foodPreference : null;
if ($food === null) {
    if (preg_match('/\b(no|without)\s+(?:food|meals?)\b/i', $message)) {
        $food = 0;
    } elseif (preg_match('/\b(food|meals|meal)\b/i', $message)) {
        $food = 1;
    }
}
$acPreference = (string) ($preferences["ac"] ?? "");
$ac = in_array($acPreference, ["0", "1"], true) ? (int) $acPreference : null;
if ($ac === null) {
    if (preg_match('/\b(no|without)\s+(?:ac|air[\s-]?conditioning)\b/i', $message)) {
        $ac = 0;
    } elseif (preg_match('/\b(ac|air[\s-]?conditioning)\b/i', $message)) {
        $ac = 1;
    }
}
$sharing = trim((string) ($preferences["sharing"] ?? ""));
if ($sharing === "") {
    if (preg_match('/\bsingle\b/i', $message)) {
        $sharing = "single";
    } elseif (preg_match('/\bdouble\b/i', $message)) {
        $sharing = "double";
    } elseif (preg_match('/\btriple\b/i', $message)) {
        $sharing = "triple";
    } elseif (preg_match('/\bdorm(?:itory)?\b/i', $message)) {
        $sharing = "dormitory";
    }
}
if (!in_array($sharing, ["", "single", "double", "triple", "dormitory"], true)) {
    http_response_code(400);
    echo json_encode(["error" => "Choose a valid room-sharing preference"]);
    exit;
}
if (($maxBudget !== "" && (!is_numeric($maxBudget) || (float) $maxBudget < 0)) ||
    ($minBudget !== "" && (!is_numeric($minBudget) || (float) $minBudget < 0)) ||
    ($minBudget !== "" && $maxBudget !== "" && (float) $minBudget > (float) $maxBudget)) {
    http_response_code(400);
    echo json_encode(["error" => "Enter a valid monthly budget range"]);
    exit;
}

$conditions = [];
$params = [];
$monthlyRent = "COALESCE(
    (SELECT MIN(COALESCE(ro.monthly_rent, p.price))
     FROM property_room_options ro
     WHERE ro.property_id = p.id AND ro.available_beds > 0),
    p.price
)";
if ($location !== "") {
    $conditions[] = "(p.city LIKE ? OR p.area LIKE ? OR d.full_address LIKE ? OR d.landmark LIKE ?)";
    $locationLike = "%" . strtr($location, ["\\" => "\\\\", "%" => "\\%", "_" => "\\_"]) . "%";
    array_push($params, $locationLike, $locationLike, $locationLike, $locationLike);
}
if ($maxBudget !== "") {
    $conditions[] = "$monthlyRent <= ?";
    $params[] = (float) $maxBudget;
}
if ($minBudget !== "") {
    $conditions[] = "$monthlyRent >= ?";
    $params[] = (float) $minBudget;
}
if ($gender !== "") {
    $conditions[] = "p.gender = ?";
    $params[] = $gender;
}
if ($food === 1) {
    $conditions[] = "(d.food_available = 1 OR EXISTS (
        SELECT 1 FROM property_amenities pa JOIN amenities a ON a.id = pa.amenity_id
        WHERE pa.property_id = p.id AND a.name = 'Meals'
    ))";
} elseif ($food === 0) {
    $conditions[] = "d.food_available = 0";
}
if ($ac === 1) {
    $conditions[] = "(d.ac_available = 1 OR EXISTS (
        SELECT 1 FROM property_amenities pa JOIN amenities a ON a.id = pa.amenity_id
        WHERE pa.property_id = p.id AND a.name = 'AC'
    ))";
} elseif ($ac === 0) {
    $conditions[] = "d.ac_available = 0";
}
if ($sharing !== "") {
    $conditions[] = "EXISTS (
        SELECT 1 FROM property_room_options ro
        WHERE ro.property_id = p.id AND ro.sharing_type = ? AND ro.available_beds > 0
    )";
    $params[] = $sharing;
}
$where = $conditions ? " WHERE " . implode(" AND ", $conditions) : "";
$statement = $pdo->prepare(
    "SELECT p.id, p.name, p.city, p.area, p.price, p.gender, p.rating, p.image, p.description,
            d.property_type, d.availability_status, d.verification_status,
            $monthlyRent AS starting_room_rent,
            (SELECT GROUP_CONCAT(DISTINCT a.name ORDER BY a.name SEPARATOR ', ')
             FROM property_amenities pa JOIN amenities a ON a.id = pa.amenity_id
             WHERE pa.property_id = p.id) AS amenity_names
     FROM properties p
     LEFT JOIN property_details d ON d.property_id = p.id" . $where .
    " ORDER BY $monthlyRent ASC, p.id DESC LIMIT 8"
);
$statement->execute($params);
$items = $statement->fetchAll(PDO::FETCH_ASSOC);

$criteria = [];
if ($location !== "") {
    $criteria[] = "near " . $location;
}
if ($minBudget !== "" || $maxBudget !== "") {
    $criteria[] = "within your monthly rent range";
}
if ($gender !== "") {
    $criteria[] = strtolower($gender) . " accommodation";
}
if ($food === 1) {
    $criteria[] = "with meals";
}
if ($food === 0) {
    $criteria[] = "without meals";
}
if ($ac === 1) {
    $criteria[] = "with AC";
}
if ($ac === 0) {
    $criteria[] = "without AC";
}
if ($sharing !== "") {
    $criteria[] = $sharing . " rooms";
}
$reply = $items
    ? "I found " . count($items) . " real Roomly listing" . (count($items) === 1 ? "" : "s") .
      ($criteria ? " matching " . implode(", ", $criteria) . "." : ".") .
      " Prices and amenities below come from the property records."
    : "No current Roomly listings match those filters. Try a broader location or budget.";
if (!$items && $location !== "" && !$criteria) {
    $reply = "There are no current Roomly listings for that location.";
}
echo json_encode([
    "reply" => $reply,
    "criteria" => [
        "location" => $location,
        "min_budget" => $minBudget === "" ? null : (float) $minBudget,
        "max_budget" => $maxBudget === "" ? null : (float) $maxBudget,
        "gender" => $gender,
        "food" => $food,
        "ac" => $ac,
        "sharing" => $sharing
    ],
    "properties" => $items
]);
