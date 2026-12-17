<?php
/**
 * お問い合わせフォーム（/contact/）の送信先。Contact Form 7 の代わり。
 *
 * - 送られた内容をサイト運営者へメールで知らせ、お問い合わせした方へ自動返信メールを送る。
 * - 受信用のメールアドレスなどの設定は、公開リポジトリに載せないよう、ドキュメントルートの
 *   1 つ上に置く contact-config.php から読む（見本: deploy/contact-config.example.php）。
 * - fetch（Accept: application/json）からの送信には JSON を返し、JavaScript が動かない環境からの
 *   送信は、成功したら送信完了ページへ移動させる。
 * - サーバーの PHP のバージョンが変わっても動くよう、PHP 7.4 で使える書き方だけにしている。
 */

declare(strict_types=1);

const THANKS_URL = '/contact/thanks/';
// フォームの maxlength と合わせる
const MAX_LINE_LENGTH = 400;
const MAX_MESSAGE_LENGTH = 2000;
// 送信数の上限の既定値（contact-config.php で変えられる）
const DEFAULT_LIMIT_PER_IP = 3;          // 同じ IP から 10 分間に
const DEFAULT_LIMIT_PER_HOUR = 20;       // サイト全体で 1 時間に
const IP_WINDOW_SECONDS = 600;
const SITE_WINDOW_SECONDS = 3600;

mb_language('uni');
mb_internal_encoding('UTF-8');
date_default_timezone_set('Asia/Tokyo');

$wantsJson = strpos($_SERVER['HTTP_ACCEPT'] ?? '', 'application/json') !== false;

/**
 * 結果を返して終了する。JSON を求められていなければ、成功時は送信完了ページへ移動させ、
 * 失敗時は簡単なお知らせのページを出す。
 */
function respond(int $status, string $message): void
{
    global $wantsJson;
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');

    if ($wantsJson) {
        http_response_code($status);
        header('Content-Type: application/json; charset=UTF-8');
        echo json_encode(['ok' => $status < 300, 'message' => $message], JSON_UNESCAPED_UNICODE);
        exit;
    }

    if ($status < 300) {
        header('Location: ' . THANKS_URL, true, 303);
        exit;
    }

    http_response_code($status);
    header('Content-Type: text/html; charset=UTF-8');
    $text = htmlspecialchars($message, ENT_QUOTES, 'UTF-8');
    echo '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="robots" content="noindex">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1"><title>お問い合わせ</title></head>'
        . '<body><p>' . $text . '</p><p><a href="/contact/">お問い合わせページへ戻る</a></p></body></html>';
    exit;
}

/** 失敗の詳細はサーバーのエラーログにだけ残す（画面には出さない） */
function logError(string $message): void
{
    error_log('[contact/send.php] ' . $message);
}

/**
 * 送られた値を取り出す。1 行の欄は改行や制御文字を含んでいたら null（不正）を返す。
 * 複数行の欄は改行とタブ以外の制御文字を取り除く。
 */
function field(string $name, bool $multiline = false): ?string
{
    $value = $_POST[$name] ?? '';
    if (!is_string($value) || !mb_check_encoding($value, 'UTF-8')) {
        return null;
    }
    $value = str_replace(["\r\n", "\r"], "\n", $value);
    if ($multiline) {
        $value = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $value);
    } elseif (preg_match('/[\x00-\x1F\x7F]/', $value)) {
        return null;
    }
    return trim((string) $value);
}

function isEmail(string $value): bool
{
    return filter_var($value, FILTER_VALIDATE_EMAIL) !== false;
}

/**
 * 表示名つきの From ヘッダーの値（表示名は設定ファイルの値だけを使う）。
 * 「Code:HOSHI」の「:」のような記号がメールの書式として誤読されないよう、英数字だけの名前は
 * 引用符で囲み、日本語を含む名前は全体を MIME エンコードする。
 */
function fromHeader(array $config): string
{
    $name = isset($config['from_name']) && is_string($config['from_name']) ? $config['from_name'] : '';
    $name = (string) preg_replace('/[\x00-\x1F\x7F]/', '', $name);
    if ($name === '') {
        return $config['from'];
    }
    $displayName = preg_match('/[^\x20-\x7E]/', $name)
        ? '=?UTF-8?B?' . base64_encode($name) . '?='
        : '"' . addcslashes($name, '"\\') . '"';
    return $displayName . ' <' . $config['from'] . '>';
}

/**
 * 送信数の上限を超えていないか確かめ、超えていなければ今回の送信を記録する。
 * 記録は IP アドレスをハッシュにして、ドキュメントルートの外のファイルに残す。
 * 記録できないときは、上限を確かめられないので送らない（'error' を返し、ログを残す）。
 *
 * @return string 'ok' | 'limited' | 'error'
 */
function checkRateLimit(string $dir, string $ip, int $perIp, int $perHour): string
{
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        logError("送信の記録用ディレクトリを作れません: {$dir}");
        return 'error';
    }
    $handle = @fopen($dir . '/send-log.json', 'c+');
    if ($handle === false) {
        logError('送信の記録用ファイルを開けません');
        return 'error';
    }
    if (!flock($handle, LOCK_EX)) {
        fclose($handle);
        logError('送信の記録用ファイルをロックできません');
        return 'error';
    }

    $now = time();
    $records = json_decode((string) stream_get_contents($handle), true);
    $records = is_array($records) ? $records : [];
    // 1 時間より古い記録は捨てる
    $records = array_values(array_filter($records, function ($record) use ($now) {
        return is_array($record) && isset($record['t'], $record['ip']) && $record['t'] > $now - SITE_WINDOW_SECONDS;
    }));

    $ipHash = hash('sha256', $ip);
    $sameIp = count(array_filter($records, function ($record) use ($now, $ipHash) {
        return $record['ip'] === $ipHash && $record['t'] > $now - IP_WINDOW_SECONDS;
    }));

    $result = 'ok';
    if ($sameIp >= $perIp || count($records) >= $perHour) {
        $result = 'limited';
    } else {
        $records[] = ['t' => $now, 'ip' => $ipHash];
    }

    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, (string) json_encode($records));
    fflush($handle);
    flock($handle, LOCK_UN);
    fclose($handle);
    return $result;
}

// ---- リクエストの確認 ---------------------------------------------------------

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    respond(405, 'このページは直接開けません。');
}

// ほかのサイトのページからの送信は受け付けない（ブラウザは POST に Origin を付ける）
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '') {
    $originHost = (string) parse_url($origin, PHP_URL_HOST);
    $originPort = parse_url($origin, PHP_URL_PORT);
    $originHost .= $originPort ? ':' . $originPort : '';
    if (strtolower($originHost) !== strtolower($_SERVER['HTTP_HOST'] ?? '')) {
        respond(403, '送信元が正しくありません。');
    }
}

// ---- 設定の読み込み -----------------------------------------------------------

$baseDir = dirname((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''));
$configPath = $baseDir . '/contact-config.php';
$config = is_file($configPath) ? require $configPath : null;
if (!is_array($config) || !isEmail((string) ($config['to'] ?? '')) || !isEmail((string) ($config['from'] ?? ''))) {
    logError("設定ファイルがないか、to・from のメールアドレスが正しくありません: {$configPath}");
    respond(500, '送信に失敗しました。時間をおいて再度お試しください。');
}

// ---- 入力内容の確認 -----------------------------------------------------------

// 人には見えない欄に入力があれば、機械的な送信とみなして、送ったふりだけする
if (($_POST['_gotcha'] ?? '') !== '') {
    respond(200, 'ok');
}

$values = [
    'name' => field('name'),
    'kana' => field('kana'),
    'company' => field('company'),
    'email' => field('email'),
    'tel' => field('tel'),
    'message' => field('message', true),
];
$required = ['name', 'kana', 'email', 'tel', 'message'];

$valid = true;
foreach ($values as $key => $value) {
    $max = $key === 'message' ? MAX_MESSAGE_LENGTH : MAX_LINE_LENGTH;
    if ($value === null || mb_strlen($value) > $max || (in_array($key, $required, true) && $value === '')) {
        $valid = false;
    }
}
if (!$valid || !isEmail((string) $values['email'])) {
    respond(400, '入力内容に誤りがあります。入力欄をご確認ください。');
}

// ---- 送信数の上限 -------------------------------------------------------------

$limit = checkRateLimit(
    $baseDir . '/contact-data',
    (string) ($_SERVER['REMOTE_ADDR'] ?? ''),
    (int) ($config['limit_per_ip'] ?? DEFAULT_LIMIT_PER_IP),
    (int) ($config['limit_per_hour'] ?? DEFAULT_LIMIT_PER_HOUR)
);
if ($limit === 'limited') {
    respond(429, '短時間に送信が続いたため、受け付けを止めています。時間をおいて再度お試しください。');
}
if ($limit === 'error') {
    respond(500, '送信に失敗しました。時間をおいて再度お試しください。');
}

// ---- メールの送信 -------------------------------------------------------------

$labels = [
    'name' => 'お名前',
    'kana' => 'フリガナ',
    'company' => '会社名',
    'email' => 'メールアドレス',
    'tel' => '電話番号',
    'message' => 'お問い合わせ内容',
];
$summary = '';
foreach ($labels as $key => $label) {
    $value = $values[$key] === '' ? '（未入力）' : $values[$key];
    $summary .= $key === 'message' ? "■{$label}\n{$value}\n" : "■{$label}\n{$value}\n\n";
}

$from = fromHeader($config);
$envelope = '-f' . $config['from'];

// 1. サイト運営者への通知（返信ボタンでお問い合わせした方へ返せるよう Reply-To を付ける）
$notifySubject = (string) ($config['notify_subject'] ?? '【Code:HOSHI】お問い合わせがありました');
$notifyBody = "サイトのお問い合わせフォームから送信がありました。\n\n" . $summary
    . "\n――――――――\n送信日時：" . date('Y年n月j日 H:i') . "\n";
// ヘッダーは配列で渡し、行の区切り方は PHP に任せる（PHP 7.2 以降）
$notifyHeaders = ['From' => $from, 'Reply-To' => (string) $values['email']];

if (!mb_send_mail($config['to'], $notifySubject, $notifyBody, $notifyHeaders, $envelope)) {
    logError('通知メールを送れませんでした');
    respond(500, '送信に失敗しました。時間をおいて再度お試しください。');
}

// 2. お問い合わせした方への自動返信（失敗しても、通知は届いているので成功として扱う）
$replySubject = (string) ($config['reply_subject'] ?? '【Code:HOSHI】お問い合わせありがとうございます');
$replyHeader = str_replace('{name}', (string) $values['name'], (string) ($config['reply_body_header'] ?? "{name} 様\n\nお問い合わせありがとうございます。\n以下の内容で受け付けました。"));
$replyFooter = (string) ($config['reply_body_footer'] ?? '');
$replyBody = $replyHeader . "\n\n――――――――\n" . $summary . "――――――――\n" . ($replyFooter === '' ? '' : "\n" . $replyFooter . "\n");

if (!mb_send_mail((string) $values['email'], $replySubject, $replyBody, ['From' => $from], $envelope)) {
    logError('自動返信メールを送れませんでした');
}

respond(200, 'ok');
