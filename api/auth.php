<?php
require_once __DIR__ . "/session.php";
require_once __DIR__ . "/db.php";

$method = $_SERVER["REQUEST_METHOD"];
if ($method === "POST") {
    $input = json_decode(file_get_contents("php://input"), true) ?: $_POST;
    $action = $input["action"] ?? "login";

    if ($action === "signup") {
        $name = trim($input["name"] ?? "");
        $email = strtolower(trim($input["email"] ?? ""));
        $password = $input["password"] ?? "";
        $phone = trim($input["phone"] ?? "");
        $role = $input["role"] ?? "student";
        if (!in_array($role, ["student", "owner"], true)) {
            http_response_code(400);
            echo json_encode(["error" => "Choose student or owner for your account"]);
            exit;
        }
        if ($name === "" || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($password) < 6) {
            http_response_code(400);
            echo json_encode(["error" => "Valid name, email and a 6-character password are required"]);
            exit;
        }
        $exists = $pdo->prepare("SELECT id FROM users WHERE email = ?");
        $exists->execute([$email]);
        if ($exists->fetch()) {
            http_response_code(409);
            echo json_encode(["error" => "An account with this email already exists"]);
            exit;
        }
        $pdo->beginTransaction();
        try {
            $statement = $pdo->prepare("INSERT INTO users (name, email, password, phone) VALUES (?, ?, ?, ?)");
            $statement->execute([$name, $email, password_hash($password, PASSWORD_DEFAULT), $phone]);
            $id = (int) $pdo->lastInsertId();
            $roleInsert = $pdo->prepare("INSERT INTO user_roles (user_id, role) VALUES (?, ?)");
            $roleInsert->execute([$id, $role]);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
        $user = ["id" => $id, "name" => $name, "email" => $email, "roles" => [$role], "role" => $role];
    } else {
        $email = strtolower(trim($input["email"] ?? ""));
        $password = $input["password"] ?? "";
        $statement = $pdo->prepare(
            "SELECT u.id, u.name, u.email, u.password, COALESCE(um.status, 'active') AS account_status
             FROM users u LEFT JOIN user_moderation um ON um.user_id = u.id WHERE u.email = ?"
        );
        $statement->execute([$email]);
        $record = $statement->fetch(PDO::FETCH_ASSOC);
        if (!$record || !password_verify($password, $record["password"])) {
            http_response_code(401);
            echo json_encode(["error" => "Invalid email or password"]);
            exit;
        }
        if ($record["account_status"] !== "active") {
            http_response_code(403);
            echo json_encode(["error" => "This account is currently suspended"]);
            exit;
        }
        $roleQuery = $pdo->prepare("SELECT role FROM user_roles WHERE user_id = ? ORDER BY FIELD(role, 'admin', 'owner', 'student')");
        $roleQuery->execute([(int) $record["id"]]);
        $roles = $roleQuery->fetchAll(PDO::FETCH_COLUMN);
        if (!$roles) {
            $roleInsert = $pdo->prepare("INSERT IGNORE INTO user_roles (user_id, role) VALUES (?, 'student')");
            $roleInsert->execute([(int) $record["id"]]);
            $roles = ["student"];
        }
        $user = ["id" => (int) $record["id"], "name" => $record["name"], "email" => $record["email"], "roles" => $roles, "role" => $roles[0]];
    }
    $_SESSION["user"] = $user;
    session_regenerate_id(true);
    echo json_encode([
        "success" => true,
        "user" => $user,
        "csrf_token" => roomly_csrf_token()
    ]);
} elseif ($method === "GET") {
    $user = $_SESSION["user"] ?? null;
    if ($user) {
        $status = $pdo->prepare("SELECT status FROM user_moderation WHERE user_id = ?");
        $status->execute([(int) $user["id"]]);
        if ($status->fetchColumn() === "suspended") {
            unset($_SESSION["user"]);
            $user = null;
        }
    }
    if ($user) {
        $roleQuery = $pdo->prepare("SELECT role FROM user_roles WHERE user_id = ? ORDER BY FIELD(role, 'admin', 'owner', 'student')");
        $roleQuery->execute([(int) $user["id"]]);
        $user["roles"] = $roleQuery->fetchAll(PDO::FETCH_COLUMN);
        $user["role"] = $user["roles"][0] ?? "student";
        $_SESSION["user"] = $user;
    }
    echo json_encode([
        "user" => $user,
        "csrf_token" => roomly_csrf_token()
    ]);
} elseif ($method === "DELETE") {
    session_destroy();
    echo json_encode(["success" => true]);
} else {
    http_response_code(405);
    echo json_encode(["error" => "Method not allowed"]);
}
