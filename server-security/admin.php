<?php
declare(strict_types=1);

/*
 * Hseenjd Admin Security Gate — PHP 8.2+ / PDO SQLite / Argon2id
 * Standalone backend baseline. Do NOT place its SQLite database in the web root.
 * Create the first administrator from CLI: php admin.php create-admin
 */

const SESSION_IDLE = 900;
const LOGIN_WINDOW = 900;
const LOGIN_LIMIT = 5;

if (PHP_SAPI === 'cli' && ($argv[1] ?? '') === 'create-admin') {
    if (!extension_loaded('pdo_sqlite') || !in_array('argon2id', password_algos(), true)) {
        fwrite(STDERR, "Requires PDO SQLite and Argon2id support.\n"); exit(1);
    }
    $dbPath = getenv('BAWABA_DB') ?: '/var/lib/hseenjd-admin/admin.sqlite';
    if (!is_dir(dirname($dbPath)) && !mkdir(dirname($dbPath), 0700, true)) {
        fwrite(STDERR, "Cannot create database directory.\n"); exit(1);
    }
    $pdo = new PDO('sqlite:' . $dbPath, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $pdo->exec("CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL)");
    $pdo->exec("CREATE TABLE IF NOT EXISTS attempts(id INTEGER PRIMARY KEY, email_key TEXT NOT NULL, ip_key TEXT NOT NULL, attempted_at INTEGER NOT NULL)");
    $pdo->exec("CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, happened_at INTEGER NOT NULL, email TEXT NOT NULL, event TEXT NOT NULL)");
    fwrite(STDOUT, "Admin email: ");
    $email = strtolower(trim((string)fgets(STDIN)));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) { fwrite(STDERR, "Invalid email.\n"); exit(1); }
    fwrite(STDOUT, "Password (hidden input is recommended via terminal): ");
    if (function_exists('readline')) $password = (string)readline();
    else $password = rtrim((string)fgets(STDIN), "\r\n");
    if (strlen($password) < 14 || strlen($password) > 200) { fwrite(STDERR, "Use 14–200 characters.\n"); exit(1); }
    $hash = password_hash($password, PASSWORD_ARGON2ID);
    $stmt = $pdo->prepare("INSERT INTO admins(email,password_hash,created_at) VALUES(?,?,?)");
    $stmt->execute([$email, $hash, time()]);
    @chmod($dbPath, 0600);
    fwrite(STDOUT, "Administrator created. Store the password safely and remove CLI history if applicable.\n");
    exit(0);
}

if (PHP_SAPI === 'cli') {
    fwrite(STDERR, "Usage: php admin.php create-admin\n"); exit(2);
}
if (!extension_loaded('pdo_sqlite') || !in_array('argon2id', password_algos(), true)) {
    http_response_code(503); exit('Server security requirements are not met.');
}

$https = isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== '' && $_SERVER['HTTPS'] !== 'off';
if (!$https) { http_response_code(400); exit('HTTPS is required.'); }

$dbPath = getenv('BAWABA_DB') ?: '/var/lib/hseenjd-admin/admin.sqlite';
if (!is_file($dbPath) || !is_readable($dbPath)) { http_response_code(503); exit('Admin service is not initialized.'); }
$pdo = new PDO('sqlite:' . $dbPath, null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES => false,
]);
$pdo->exec('PRAGMA busy_timeout=5000');

header_remove('X-Powered-By');
header('Content-Type: text/html; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: no-referrer');
header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
header('Cache-Control: no-store, private');
header('X-Robots-Tag: noindex, nofollow');

ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
ini_set('session.cookie_httponly', '1');
ini_set('session.cookie_secure', '1');
ini_set('session.cookie_samesite', 'Strict');
session_name('__Host-HseenjdAdmin');
session_set_cookie_params(['lifetime'=>0, 'path'=>'/', 'secure'=>true, 'httponly'=>true, 'samesite'=>'Strict']);
session_start();

function h(string $s): string { return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }
function clientIp(): string {
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : 'unknown';
}
function csrfToken(): string {
    if (!isset($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(32));
    return $_SESSION['csrf'];
}
function verifyCsrf(): void {
    $token = (string)($_POST['_csrf'] ?? '');
    if (!isset($_SESSION['csrf']) || !hash_equals($_SESSION['csrf'], $token)) {
        http_response_code(419); exit('Request expired. Reload and try again.');
    }
}
function audit(PDO $pdo, string $email, string $event): void {
    $q = $pdo->prepare('INSERT INTO audit(happened_at,email,event) VALUES(?,?,?)');
    $q->execute([time(), $email, $event]);
}
function page(string $body): never {
    echo '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hseenjd Admin</title><body style="font:16px system-ui;max-width:760px;margin:8vh auto;padding:24px;background:#f4f7fb;color:#15233b"><main style="background:white;padding:28px;border-radius:16px;box-shadow:0 8px 32px #15233b18">' . $body . '</main></body></html>';
    exit;
}

if (isset($_SESSION['admin_id'])) {
    if (time() - (int)($_SESSION['last_seen'] ?? 0) > SESSION_IDLE) {
        $_SESSION = []; session_destroy(); page('<h1>Session expired</h1><p>Please sign in again.</p>');
    }
    $_SESSION['last_seen'] = time();
}
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    verifyCsrf();
    $action = (string)($_POST['action'] ?? '');
    if ($action === 'logout') {
        if (isset($_SESSION['email'])) audit($pdo, (string)$_SESSION['email'], 'logout');
        $_SESSION = []; session_regenerate_id(true); session_destroy();
        page('<h1>Signed out</h1><p>You have safely signed out.</p><a href="./">Sign in</a>');
    }
    if ($action === 'login' && !isset($_SESSION['admin_id'])) {
        $email = strtolower(trim((string)($_POST['email'] ?? '')));
        $password = (string)($_POST['password'] ?? '');
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($password) > 200) {
            usleep(250000); page('<h1>Sign in failed</h1><p>Check your details and try again.</p><a href="./">Back</a>');
        }
        $since = time() - LOGIN_WINDOW;
        $key = hash('sha256', $email);
        $ipKey = hash('sha256', clientIp());
        $del = $pdo->prepare('DELETE FROM attempts WHERE attempted_at < ?'); $del->execute([$since]);
        $count = $pdo->prepare('SELECT COUNT(*) FROM attempts WHERE attempted_at >= ? AND (email_key=? OR ip_key=?)');
        $count->execute([$since, $key, $ipKey]);
        if ((int)$count->fetchColumn() >= LOGIN_LIMIT) {
            http_response_code(429); page('<h1>Temporarily locked</h1><p>Try again later.</p>');
        }
        $ins = $pdo->prepare('INSERT INTO attempts(email_key,ip_key,attempted_at) VALUES(?,?,?)');
        $ins->execute([$key, $ipKey, time()]);
        $q = $pdo->prepare('SELECT id,email,password_hash FROM admins WHERE email=? LIMIT 1');
        $q->execute([$email]); $admin = $q->fetch();
        $valid = $admin && password_verify($password, $admin['password_hash']);
        if (!$valid) {
            usleep(250000);
            page('<h1>Sign in failed</h1><p>Check your details and try again.</p><a href="./">Back</a>');
        }
        session_regenerate_id(true);
        $_SESSION['admin_id'] = (int)$admin['id'];
        $_SESSION['email'] = (string)$admin['email'];
        $_SESSION['last_seen'] = time();
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
        $clear = $pdo->prepare('DELETE FROM attempts WHERE email_key=?'); $clear->execute([$key]);
        audit($pdo, (string)$admin['email'], 'login_success');
    }
}
if (!isset($_SESSION['admin_id'])) {
    page('<h1>Administrator sign in</h1><p>Protected access</p><form method="post"><input type="hidden" name="_csrf" value="'.h(csrfToken()).'"><input type="hidden" name="action" value="login"><label>Email<br><input name="email" type="email" autocomplete="username" required maxlength="254" style="width:100%;padding:12px;margin:8px 0 16px"></label><label>Password<br><input name="password" type="password" autocomplete="current-password" required maxlength="200" style="width:100%;padding:12px;margin:8px 0 16px"></label><button style="padding:12px 20px">Sign in</button></form>');
}
page('<h1>Admin security gate</h1><p>Signed in as <strong>'.h((string)$_SESSION['email']).'</strong>.</p><p>This is a secure login shell, not a replacement for server-side authorization on your store APIs or Supabase Row Level Security.</p><form method="post"><input type="hidden" name="_csrf" value="'.h(csrfToken()).'"><input type="hidden" name="action" value="logout"><button>Sign out</button></form>');
