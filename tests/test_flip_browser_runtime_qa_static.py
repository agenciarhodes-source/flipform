from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def test_runtime_ticket_guards_and_no_get_side_effect():
    route = (ROOT / "app/api/diagnostics/flip-browser/route.ts").read_text()
    guard = (ROOT / "lib/gojus/browser-qa-policy.ts").read_text()
    get_handler = route.split("export async function GET", 1)[1].split("async function readTicket", 1)[0]
    post = route.split("export async function POST", 1)[1]
    assert "fetch(" not in get_handler and "stagingBrowserQaAllowed" in get_handler
    assert post.index("stagingBrowserQaAllowed") < post.index("parseQaTicket") < post.index("await fetch(")
    assert "req.headers.get('origin')" in post and "req.nextUrl.search" in post
    assert "size>256" in route and "parseQaTicket" in route
    assert "FLIP_BROWSER_QA_OPERATOR_KEY" in guard and "validOperatorKey" in guard
    assert "FLIP_BROWSER_QA_EXPIRES_AT_MS" not in guard and "FLIP_BROWSER_QA_RUN_ID" not in guard
    assert "hostname===env.VERCEL_URL" in guard and "VERCEL_ENV==='production'" in guard
    assert "prisma" not in route and "resolveAttachmentStorage" not in route
    assert "redirect:'error'" in post

def test_worker_claims_named_vm_and_never_resumes():
    worker = (ROOT / "workers/browser/api/qa.mjs").read_text()
    policy = (ROOT / "workers/browser/qa-policy.mjs").read_text()
    assert worker.index("!authorized(") < worker.index("await Sandbox.create(")
    assert "name:'flip-browser-qa-'+req.body.runId" in worker
    assert "Sandbox.getOrCreate(" not in worker and "Sandbox.get(" not in worker
    assert "persistent:false" in worker and "networkPolicy:'deny-all'" in worker
    assert "await sandbox.stop()" in worker
    assert "validQaWindow(body.issuedAtMs,body.expiresAtMs,now)" in policy
    assert "timingSafeEqual" in policy

def test_html_form_preserves_origin_without_external_referrer():
    route = (ROOT / "app/api/diagnostics/flip-browser/route.ts").read_text()
    get_handler = route.split("export async function GET", 1)[1].split("async function readTicket", 1)[0]
    post = route.split("export async function POST", 1)[1]
    assert "'Referrer-Policy':'no-referrer'" in route.split("const form=", 1)[0]
    assert "'Referrer-Policy':'same-origin'" in get_handler
    assert "req.headers.get('origin')!=='https://'+req.nextUrl.hostname" in post
    assert "form-action 'self'" in get_handler
    assert post.index("req.headers.get('origin')") < post.index("parseQaTicket") < post.index("await fetch(")

def test_diagnostic_logging_is_staging_only_and_contains_no_raw_input():
    route = (ROOT / "app/api/diagnostics/flip-browser/route.ts").read_text()
    policy = (ROOT / "workers/browser/qa-policy.mjs").read_text()
    post = route.split("export async function POST", 1)[1]
    assert post.index("stagingBrowserQaAllowed") < post.index("console.info(")
    lines = [line.strip() for line in route.splitlines() if "console." in line]
    assert len(lines) == 4
    assert "console.info('flip_browser_qa_rejected:query')" in lines[0]
    assert "console.info('flip_browser_qa_rejected:origin')" in lines[1]
    assert lines[2] == "console.info('flip_browser_qa_rejected',reason);"
    assert lines[3] == "console.info('flip_browser_qa_ticket_accepted');"
    assert "reason:'signature'" in policy and "reason:'expired'" in policy and "reason:'future'" in policy
    assert "return json({error:'not_found'},404)" in post
