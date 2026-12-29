<?php
require_once __DIR__ . "/db.php";

function nearbyResponse($status, $body) {
    http_response_code($status);
    echo json_encode($body);
    exit;
}

function nearbyRequest($url) {
    $context = stream_context_create([
        "http" => [
            "method" => "GET",
            "header" => "User-Agent: Roomly/1.0 (student accommodation nearby places)\r\nAccept: application/json\r\n",
            "timeout" => 12,
            "ignore_errors" => true
        ]
    ]);
    $body = @file_get_contents($url, false, $context);
    if ($body === false) {
        return null;
    }
    $status = 0;
    foreach (($http_response_header ?? []) as $header) {
        if (preg_match('/^HTTP\/\S+\s+(\d{3})/', $header, $matches)) {
            $status = (int) $matches[1];
        }
    }
    if ($status < 200 || $status >= 300) {
        return null;
    }
    $decoded = json_decode($body, true);
    return is_array($decoded) ? $decoded : null;
}

$propertyId = filter_var($_GET["property_id"] ?? null, FILTER_VALIDATE_INT);
if (!$propertyId || $propertyId < 1) {
    nearbyResponse(400, ["error" => "A valid property id is required"]);
}

$statement = $pdo->prepare(
    "SELECT p.city, p.area, d.full_address, d.landmark, d.latitude, d.longitude
     FROM properties p
     LEFT JOIN property_details d ON d.property_id = p.id
     WHERE p.id = ?"
);
$statement->execute([$propertyId]);
$property = $statement->fetch(PDO::FETCH_ASSOC);
if (!$property) {
    nearbyResponse(404, ["error" => "Property not found"]);
}

$latitude = is_numeric($property["latitude"]) ? (float) $property["latitude"] : null;
$longitude = is_numeric($property["longitude"]) ? (float) $property["longitude"] : null;
$locationSource = "property";
if ($latitude === null || $longitude === null ||
    $latitude < -90 || $latitude > 90 || $longitude < -180 || $longitude > 180) {
    $address = trim(implode(", ", array_filter([
        $property["full_address"],
        $property["landmark"],
        $property["area"],
        $property["city"]
    ], function ($value) {
        return is_string($value) && trim($value) !== "";
    })));
    if ($address === "") {
        nearbyResponse(200, [
            "available" => false,
            "message" => "A precise address or coordinates have not been provided for this property.",
            "places" => []
        ]);
    }
    $geocoded = nearbyRequest(
        "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=" . rawurlencode($address)
    );
    if (!is_array($geocoded) || empty($geocoded[0]["lat"]) || empty($geocoded[0]["lon"])) {
        nearbyResponse(200, [
            "available" => false,
            "message" => "The property location could not be resolved right now. Please try again later.",
            "places" => []
        ]);
    }
    $latitude = (float) $geocoded[0]["lat"];
    $longitude = (float) $geocoded[0]["lon"];
    $locationSource = "nominatim";
}

$lat = number_format($latitude, 7, ".", "");
$lon = number_format($longitude, 7, ".", "");
$radius = 2000;
$query = '[out:json][timeout:20];(' .
    'node["amenity"~"^(college|university|hospital|bus_station|bus_stop)$"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'way["amenity"~"^(college|university|hospital|bus_station|bus_stop)$"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'relation["amenity"~"^(college|university|hospital|bus_station|bus_stop)$"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'node["shop"="supermarket"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'way["shop"="supermarket"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'relation["shop"="supermarket"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'node["railway"~"^(station|halt)$"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'way["railway"~"^(station|halt)$"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'relation["railway"~"^(station|halt)$"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'node["highway"="bus_stop"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    'node["public_transport"="platform"]["bus"="yes"](around:' . $radius . ',' . $lat . ',' . $lon . ');' .
    ');out center tags 60;';
$overpass = nearbyRequest("https://overpass-api.de/api/interpreter?data=" . rawurlencode($query));
if (!is_array($overpass) || !isset($overpass["elements"]) || !is_array($overpass["elements"])) {
    nearbyResponse(503, [
        "available" => false,
        "message" => "OpenStreetMap nearby-place data is temporarily unavailable.",
        "places" => []
    ]);
}

$labels = [
    "college" => "College",
    "university" => "University",
    "hospital" => "Hospital",
    "bus_station" => "Bus stop",
    "bus_stop" => "Bus stop",
    "supermarket" => "Supermarket",
    "station" => "Railway station",
    "halt" => "Railway station"
];
$places = [];
foreach ($overpass["elements"] as $element) {
    $tags = $element["tags"] ?? [];
    $category = null;
    if (($tags["shop"] ?? "") === "supermarket") {
        $category = "supermarket";
    } elseif (isset($labels[$tags["amenity"] ?? ""])) {
        $category = $tags["amenity"];
    } elseif (isset($labels[$tags["railway"] ?? ""])) {
        $category = $tags["railway"];
    } elseif (($tags["highway"] ?? "") === "bus_stop" ||
        (($tags["public_transport"] ?? "") === "platform" && ($tags["bus"] ?? "") === "yes")) {
        $category = "bus_stop";
    }
    $placeLatitude = $element["lat"] ?? ($element["center"]["lat"] ?? null);
    $placeLongitude = $element["lon"] ?? ($element["center"]["lon"] ?? null);
    if ($category === null || !is_numeric($placeLatitude) || !is_numeric($placeLongitude)) {
        continue;
    }
    $places[] = [
        "id" => (string) ($element["type"] ?? "osm") . "/" . (string) ($element["id"] ?? ""),
        "name" => trim((string) ($tags["name"] ?? "")) ?: $labels[$category],
        "category" => $labels[$category],
        "latitude" => (float) $placeLatitude,
        "longitude" => (float) $placeLongitude
    ];
}

nearbyResponse(200, [
    "available" => true,
    "center" => ["latitude" => $latitude, "longitude" => $longitude],
    "location_source" => $locationSource,
    "radius_meters" => $radius,
    "source" => "OpenStreetMap contributors",
    "places" => $places
]);
