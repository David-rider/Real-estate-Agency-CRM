/**
 * End-to-end API smoke test. Runs against a live server + database.
 *
 *   API_URL=http://localhost:4000 npm run test:smoke
 *
 * Creates two fresh brokerages (unique emails each run) and walks through the
 * main agent workflows, plus checks that one brokerage cannot touch the other's data.
 */
import { totpAt, base32Encode, currentStep } from '../src/lib/totp';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { EMAIL, LANGS, notificationText } from '../src/lib/messages';

const API = process.env.API_URL || 'http://localhost:4000';
const run = Date.now().toString(36);
let passed = 0;

async function call(method: string, path: string, token?: string, body?: unknown) {
    const res = await fetch(`${API}${path}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, body: json };
}

async function step(name: string, fn: () => Promise<void>) {
    try {
        await fn();
        passed++;
        console.log(`  ✓ ${name}`);
    } catch (e) {
        console.error(`  ✗ ${name}`);
        throw e;
    }
}

async function register(label: string) {
    const r = await call('POST', '/api/auth/register', undefined, {
        name: `${label} Owner`, email: `${label}-${run}@smoke.test`, password: 'SmokeTest123!', orgName: `${label} Realty ${run}`,
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    await endTrial(r.body.user.orgId);
    return r.body.token as string;
}

// Shared database handle for steps that need to create staff accounts or back-date data
let sharedPrisma: PrismaClient | null = null;
const db = () => (sharedPrisma ??= new PrismaClient());

// New brokerages start on a free Elite trial; most steps check the free plan, so end it before the first request
// (the server has not cached the account yet). The trial itself is checked in its own step.
async function endTrial(orgId: string) {
    if (!process.env.DATABASE_URL) return;
    await db().organization.update({ where: { id: orgId }, data: { trialEndsAt: null } });
    await db().user.updateMany({ where: { orgId }, data: { tier: 'CORE' } });
}

// Invite someone into the owner's brokerage and accept the invitation (needs DATABASE_URL to read the token)
async function joinOrg(owner: string, label: string, role: string) {
    const email = `${label}-${run}@smoke.test`;
    const inv = await call('POST', '/api/settings/invite', owner, { email, role });
    assert.equal(inv.status, 200, JSON.stringify(inv.body));
    const row = await db().invitation.findFirst({ where: { email }, orderBy: { createdAt: 'desc' } });
    assert.ok(row, 'invitation row exists');
    const acc = await call('POST', '/api/auth/accept-invite', undefined, { name: `${label} User`, email, password: 'SmokeTest123!', inviteToken: row!.token });
    assert.equal(acc.status, 201, JSON.stringify(acc.body));
    return { token: acc.body.token as string, id: acc.body.user?.id as string };
}

async function uploadFile(token: string, bytes: Buffer, mime: string, name: string, visibility: 'PUBLIC' | 'PRIVATE') {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), name);
    form.append('visibility', visibility);
    const res = await fetch(`${API}/api/uploads`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    return { status: res.status, body: await res.json().catch(() => null) as any };
}

async function main() {
    console.log(`Smoke test against ${API}`);

    await step('health check', async () => {
        const r = await call('GET', '/api/health');
        assert.equal(r.status, 200);
        assert.match(String(r.body?.version || ''), /^\d+\.\d+\.\d+\.\d+$/, `expected 4-segment version X.Y.Z.W, got ${r.body?.version}`);
    });

    const a = await register('alpha');
    const b = await register('bravo');
    let clientId = '', propertyId = '', txId = '', offerId = '', apptId = '';

    await step('create listing with validation', async () => {
        const bad = await call('POST', '/api/properties', a, { address: '1 Test St', city: 'NYC', state: 'NY', zip: '10001', price: 'abc', beds: 1, baths: 1 });
        assert.equal(bad.status, 400);
        const r = await call('POST', '/api/properties', a, { address: '1 Test St', city: 'New York', state: 'NY', zip: '10001', price: 1000000, beds: 2, baths: 2 });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        propertyId = r.body.id;
    });

    await step('create client, detail page, duplicate detection', async () => {
        const r = await call('POST', '/api/clients', a, { firstName: 'Pat', lastName: 'Buyer', email: `pat-${run}@example.com`, phone: '555-0100', source: 'Referral', budget: '$1M' });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        clientId = r.body.id;
        assert.equal(r.body.source, 'Referral');
        const dup = await call('POST', '/api/clients', a, { firstName: 'Pat', lastName: 'Again', email: `PAT-${run}@example.com` });
        assert.equal(dup.status, 409);
        const detail = await call('GET', `/api/clients/${clientId}`, a);
        assert.equal(detail.status, 200);
        assert.equal(detail.body.firstName, 'Pat');
    });

    await step('server-side client search', async () => {
        const r = await call('GET', '/api/clients?q=pat%20buyer', a);
        assert.equal(r.status, 200);
        assert.equal(r.body.total, 1);
        const stale = await call('GET', '/api/clients?stale=true', a);
        assert.equal(stale.body.total, 1, 'never-contacted client should need follow-up');
    });

    await step('log activity updates last contact + timeline', async () => {
        const r = await call('POST', `/api/clients/${clientId}/activities`, a, { type: 'CALL', subject: 'Intro call', content: 'Wants 2BR', followUpDate: new Date(Date.now() + 86400000).toISOString() });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const t = await call('GET', `/api/clients/${clientId}/timeline`, a);
        assert.ok(t.body.some((e: any) => e.type === 'NOTE'));
        // The history is written in the viewer's language, and enum values come with labels (never shown raw)
        const created = (body: any[]) => body.find((e: any) => e.type === 'MODIFICATION');
        assert.match(created(t.body).description, /^Added as (buyer|seller|referral|renter|investor)/, created(t.body).description);
        const zh = await fetch(`${API}/api/clients/${clientId}/timeline`, { headers: { Authorization: `Bearer ${a}`, 'X-Lang': 'zh-CN' } }).then(r => r.json());
        assert.deepEqual([created(zh).title, created(zh).typeLabel], ['创建客户记录', '记录']);
        assert.ok(zh.find((e: any) => e.type === 'NOTE').title.includes('电话'), 'the note title names the activity type in Chinese');
        const stale = await call('GET', '/api/clients?stale=true', a);
        assert.equal(stale.body.total, 0);
        const tasks = await call('GET', `/api/tasks?clientId=${clientId}`, a);
        assert.equal(tasks.body.length, 1, 'follow-up task created');
    });

    await step('appointment create / update / delete', async () => {
        const r = await call('POST', '/api/appointments', a, { title: 'Showing', type: 'SHOWING', date: new Date(Date.now() + 3600000).toISOString(), clientId, propertyId });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        apptId = r.body.id;
        const badYear = await call('POST', '/api/appointments', a, { title: 'Typo', date: '123333-03-31T03:33:00Z' });
        assert.equal(badYear.status, 400, 'an impossible year is refused');
        const u = await call('PATCH', `/api/appointments/${apptId}`, a, { status: 'CONFIRMED', location: 'Lobby' });
        assert.equal(u.status, 200);
        assert.equal(u.body.status, 'CONFIRMED');
    });

    await step('offer → accept opens a deal with checklist', async () => {
        const r = await call('POST', '/api/offers', a, { amount: 950000, propertyId, clientId });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        offerId = r.body.id;
        const c = await call('PATCH', `/api/offers/${offerId}`, a, { status: 'COUNTER' });
        assert.equal(c.status, 400, 'counter needs an amount');
        const acc = await call('PATCH', `/api/offers/${offerId}`, a, { status: 'ACCEPTED' });
        assert.equal(acc.status, 200, JSON.stringify(acc.body));
        assert.ok(acc.body.transaction, 'deal opened');
        txId = acc.body.transaction.id;
        const tx = await call('GET', `/api/transactions/${txId}`, a);
        assert.ok(tx.body.checklist.length >= 6, 'closing checklist created');
        const prop = await call('GET', `/api/properties/${propertyId}`, a);
        assert.equal(prop.body.status, 'IN_CONTRACT');
    });

    await step('closing a deal creates the commission', async () => {
        const r = await call('PATCH', `/api/transactions/${txId}`, a, { status: 'CLOSED' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.commissions.length, 1);
        // 3% default of $950k, 30% firm split → 28,500 gross, 19,950 net
        assert.equal(r.body.commissions[0].netPayout, 19950);
        const again = await call('PATCH', `/api/transactions/${txId}`, a, { status: 'CLOSED', notes: 'dup check' });
        assert.equal(again.body.commissions.length, 1, 'no duplicate commission');
        const prop = await call('GET', `/api/properties/${propertyId}`, a);
        assert.equal(prop.body.status, 'SOLD');
    });

    await step('solo broker can request and approve own payout', async () => {
        const list = await call('GET', '/api/finance/commissions', a);
        assert.equal(list.status, 200, JSON.stringify(list.body));
        const id = list.body.data[0].id;
        const req = await call('POST', `/api/finance/commissions/${id}/payout`, a);
        assert.equal(req.status, 200, JSON.stringify(req.body));
        // the approval queue must tell the UI a solo broker may review their own request
        const queue = await call('GET', '/api/finance/payout-requests', a);
        assert.equal(queue.status, 200, JSON.stringify(queue.body));
        const queued = queue.body.find((q: any) => q.id === id);
        assert.ok(queued, 'request appears in the approval queue');
        assert.equal(queued.canReview, true, 'sole approver can review their own request');
        const ok = await call('POST', `/api/finance/commissions/${id}/approve`, a);
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.equal(ok.body.status, 'PAID');
    });

    await step('dashboard reflects activity', async () => {
        const r = await call('GET', '/api/dashboard', a);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.chartData.length, 6);
        assert.ok(r.body.ytdCommission >= 19950);
        // The deal closed above counts in this month's "deals closed", and the stage breakdown includes it
        assert.ok(r.body.chartData[5].deals >= 1, JSON.stringify(r.body.chartData));
        assert.deepEqual(r.body.pipeline.map((p: any) => p.stage), ['OFFER_REVIEW', 'IN_CONTRACT', 'BOARD_PACKAGE', 'CLEARED_TO_CLOSE', 'CLOSED']);
        assert.ok(r.body.pipeline.find((p: any) => p.stage === 'CLOSED').count >= 1);
    });

    await step('public listing inquiry creates a HOT lead + urgent task', async () => {
        const p2 = await call('POST', '/api/properties', a, { address: '2 Lead Ave', city: 'New York', state: 'NY', zip: '10002', price: 800000, beds: 1, baths: 1 });
        const detail = await call('GET', `/api/properties/public/${p2.body.id}`);
        assert.equal(detail.status, 200);
        assert.equal(detail.body.agent.name, 'alpha Owner');
        const bad = await call('POST', `/api/properties/public/${p2.body.id}/inquiry`, undefined, { name: 'X' });
        assert.equal(bad.status, 400);
        const r = await call('POST', `/api/properties/public/${p2.body.id}/inquiry`, undefined, { name: 'Web Lead', email: `lead-${run}@example.com`, message: 'Is it available?' });
        assert.equal(r.status, 201, JSON.stringify(r.body));
        const leads = await call('GET', '/api/clients?temperature=HOT', a);
        assert.ok(leads.body.data.some((c: any) => c.source === 'Website'));
        const notes = await call('GET', '/api/notifications', a);
        assert.ok(notes.body.notifications.some((n: any) => n.type === 'NEW_CLIENT'));
    });

    await step('open-house sign-in: consent required, answers saved, follow-up within a day', async () => {
        const oh = await register('openhouse');
        const prop = await call('POST', '/api/properties', oh, { address: '9 Open House Ln', city: 'New York', state: 'NY', zip: '10009', price: 900000, beds: 2, baths: 1 });
        assert.equal(prop.status, 201, JSON.stringify(prop.body));
        const url = `/api/properties/public/${prop.body.id}/inquiry`;
        const email = `visitor-${run}@example.com`;
        const noConsent = await call('POST', url, undefined, { name: 'Olivia Visitor', email, source: 'OPEN_HOUSE' });
        assert.equal(noConsent.status, 400, 'open-house sign-in needs consent to be contacted');
        const ok = await call('POST', url, undefined, { name: 'Olivia Visitor', email, source: 'OPEN_HOUSE', consent: true, hasAgent: 'yes', budget: '$900k', timeline: '3-6' });
        assert.equal(ok.status, 201, JSON.stringify(ok.body));

        const found = await call('GET', `/api/clients?q=${encodeURIComponent(email)}`, oh);
        assert.equal(found.body.total, 1);
        const c = await call('GET', `/api/clients/${found.body.data[0].id}`, oh);
        assert.equal(c.body.source, 'Open House');
        assert.equal(c.body.budget, '$900k');
        assert.equal(c.body.temperature, 'WARM', 'a visitor who already has an agent is not a hot lead');
        const note = (c.body.clientNotes || []).map((n: any) => n.content).join('\n');
        assert.match(note, /Working with an agent: yes/);
        assert.match(note, /Timeline: 3-6 months/);
        assert.match(note, /Agreed to be contacted at \d{4}-\d{2}-\d{2}T/);

        const tasks = await call('GET', `/api/tasks?clientId=${c.body.id}`, oh);
        assert.equal(tasks.status, 200);
        const t = (Array.isArray(tasks.body) ? tasks.body : tasks.body.data || [])[0];
        assert.ok(t && /open house/i.test(t.title), 'an open-house follow-up task is created');
        assert.equal(t.priority, 'HIGH');
        const hours = (new Date(t.dueDate).getTime() - Date.now()) / 3600000;
        assert.ok(hours > 23 && hours < 25, `due about a day later, got ${hours.toFixed(1)}h`);
    });

    await step('unbuilt integrations say so instead of faking success or data', async () => {
        for (const [method, path] of [['POST', '/api/integrations/docusign/send'], ['POST', '/api/integrations/google/connect'], ['GET', '/api/integrations/zillow/fetch?zpid=1']] as const) {
            const r = await call(method, path, a, method === 'POST' ? {} : undefined);
            assert.equal(r.status, 501, `${path}: ${JSON.stringify(r.body)}`);
            assert.equal(r.body.code, 'NOT_AVAILABLE');
        }
    });

    await step('co-agent split: commissions are shared at closing, inputs validated', async () => {
        if (!process.env.DATABASE_URL) {
            console.log('    (skipped: set DATABASE_URL to run the co-agent split check)');
            return;
        }
        const prisma = new PrismaClient();
        try {
            const owner = await register('split');
            const me = await call('GET', '/api/settings/profile', owner);
            const ownerId = me.body.id as string;
            const email = `splitagent-${run}@smoke.test`;
            assert.equal((await call('POST', '/api/settings/invite', owner, { email, role: 'AGENT' })).status, 200);
            const inv = await prisma.invitation.findFirst({ where: { email }, orderBy: { createdAt: 'desc' } });
            const acc = await call('POST', '/api/auth/accept-invite', undefined, { name: 'Split Agent', email, password: 'SmokeTest123!', inviteToken: inv!.token });
            assert.equal(acc.status, 201, JSON.stringify(acc.body));
            const coId = acc.body.user.id as string;

            const prop = await call('POST', '/api/properties', owner, { address: '7 Split St', city: 'New York', state: 'NY', zip: '10007', price: 1000000, beds: 2, baths: 2 });
            const cl = await call('POST', '/api/clients', owner, { firstName: 'Split', lastName: `Buyer${run}` });
            const tx = await call('POST', '/api/transactions', owner, { propertyId: prop.body.id, clientId: cl.body.id, price: 1000000, status: 'IN_CONTRACT' });
            assert.equal(tx.status, 201, JSON.stringify(tx.body));
            const id = tx.body.id as string;

            assert.equal((await call('PATCH', `/api/transactions/${id}`, owner, { coAgentId: ownerId })).status, 400, 'the co-agent must be someone else');
            assert.equal((await call('PATCH', `/api/transactions/${id}`, owner, { coAgentSplit: 150 })).status, 400);
            const set = await call('PATCH', `/api/transactions/${id}`, owner, { coAgentId: coId, coAgentSplit: 40, commissionRate: 2, contractDate: new Date().toISOString() });
            assert.equal(set.status, 200, JSON.stringify(set.body));

            const detail = await call('GET', `/api/transactions/${id}`, owner);
            assert.equal(detail.body.coAgent?.name, 'Split Agent');
            assert.equal(detail.body.canEdit, true);
            assert.ok(Array.isArray(detail.body.checklist) && detail.body.checklist.length > 0, 'closing checklist exists');

            assert.equal((await call('PATCH', `/api/transactions/${id}`, owner, { status: 'CLOSED' })).status, 200);
            const closed = await call('GET', `/api/transactions/${id}`, owner);
            const byAgent = Object.fromEntries(closed.body.commissions.map((c: any) => [c.agentId, c]));
            // $1,000,000 × 2% = $20,000 agent side; 60 / 40 share; then the 30% firm split
            assert.equal(byAgent[ownerId]?.grossAmount, 12000);
            assert.equal(byAgent[ownerId]?.netPayout, 8400);
            assert.equal(byAgent[coId]?.grossAmount, 8000);
            assert.equal(byAgent[coId]?.netPayout, 5600);
            // The database itself refuses a second commission for the same deal and agent
            await assert.rejects(prisma.commission.create({ data: { transactionId: id, agentId: coId, orgId: byAgent[coId].orgId, grossAmount: 1, firmSplitPercent: 0, overridePercent: 0, netPayout: 1 } }), /Unique constraint/);

            // Closing again never duplicates commissions
            await call('PATCH', `/api/transactions/${id}`, owner, { status: 'CLEARED_TO_CLOSE' });
            await call('PATCH', `/api/transactions/${id}`, owner, { status: 'CLOSED' });
            const again = await call('GET', `/api/transactions/${id}`, owner);
            assert.equal(again.body.commissions.length, 2);

            // The co-agent sees the deal and their own commission
            const coView = await call('GET', `/api/transactions/${id}`, acc.body.token);
            assert.equal(coView.status, 200);
            assert.equal(coView.body.canEdit, false, 'a co-agent can view but not edit the deal');
        } finally {
            await prisma.$disconnect();
        }
    });

    await step('custom closing checklist: managers set it, new deals use it, reset restores the standard', async () => {
        const owner = await register('checklist');
        const std = await call('GET', '/api/settings/checklist-template', owner);
        assert.equal(std.status, 200);
        assert.equal(std.body.isStandard, true);
        assert.ok(std.body.items.length >= 5);

        assert.equal((await call('PUT', '/api/settings/checklist-template', owner, { items: [] })).status, 400);
        assert.equal((await call('PUT', '/api/settings/checklist-template', owner, { items: [{ title: '', anchor: 'CONTRACT', offsetDays: 1 }] })).status, 400);
        assert.equal((await call('PUT', '/api/settings/checklist-template', owner, { items: [{ title: 'X', anchor: 'SOMEDAY', offsetDays: 1 }] })).status, 400);
        assert.equal((await call('PUT', '/api/settings/checklist-template', owner, { items: [{ title: 'X', anchor: 'CONTRACT', offsetDays: 1.5 }] })).status, 400);

        const mine = [
            { title: 'Order co-op board package', anchor: 'CONTRACT', offsetDays: 3, priority: 'HIGH' },
            { title: 'Book the moving elevator', anchor: 'CLOSING', offsetDays: -7, priority: 'LOW' },
        ];
        const put = await call('PUT', '/api/settings/checklist-template', owner, { items: mine });
        assert.equal(put.status, 200, JSON.stringify(put.body));
        assert.equal(put.body.isStandard, false);

        const prop = await call('POST', '/api/properties', owner, { address: '5 Template Way', city: 'New York', state: 'NY', zip: '10005', price: 700000, beds: 1, baths: 1 });
        const cl = await call('POST', '/api/clients', owner, { firstName: 'Tpl', lastName: `Buyer${run}` });
        const contract = new Date(Date.now() + 86400000);
        const closing = new Date(Date.now() + 40 * 86400000);
        const tx = await call('POST', '/api/transactions', owner, { propertyId: prop.body.id, clientId: cl.body.id, price: 700000, status: 'IN_CONTRACT', contractDate: contract.toISOString(), closingDate: closing.toISOString() });
        assert.equal(tx.status, 201, JSON.stringify(tx.body));
        const detail = await call('GET', `/api/transactions/${tx.body.id}`, owner);
        const titles = detail.body.checklist.map((t: any) => t.title).sort();
        assert.deepEqual(titles, ['Book the moving elevator', 'Order co-op board package'], 'the deal gets exactly the custom checklist');
        const elevator = detail.body.checklist.find((t: any) => t.title === 'Book the moving elevator');
        const days = Math.round((new Date(elevator.dueDate).getTime() - closing.getTime()) / 86400000);
        assert.equal(days, -7, 'due 7 days before closing');

        const reset = await call('PUT', '/api/settings/checklist-template', owner, { items: null });
        assert.equal(reset.status, 200);
        assert.equal(reset.body.isStandard, true);
        assert.equal((await call('GET', '/api/settings/checklist-template', owner)).body.isStandard, true);
    });

    await step('annual goal drives the dashboard progress; performance report counts sources, time to close and agents', async () => {
        const owner = await register('perf');
        const before = await call('GET', '/api/dashboard', owner);
        assert.equal(before.status, 200);
        assert.equal(before.body.annualGoal, null, 'no made-up goal before one is set');
        assert.equal((await call('PATCH', '/api/settings/profile', owner, { annualCommissionGoal: -5 })).status, 400);
        assert.equal((await call('PATCH', '/api/settings/profile', owner, { annualCommissionGoal: 120000 })).status, 200);
        const after = await call('GET', '/api/dashboard', owner);
        assert.equal(after.body.annualGoal, 120000);

        const prop = await call('POST', '/api/properties', owner, { address: '3 Perf Pl', city: 'New York', state: 'NY', zip: '10003', price: 600000, beds: 1, baths: 1 });
        const web = await call('POST', '/api/clients', owner, { firstName: 'Web', lastName: `Lead${run}`, source: 'Website' });
        await call('POST', '/api/clients', owner, { firstName: 'Ref', lastName: `Lead${run}`, source: 'Referral' });
        const contract = new Date(Date.now() - 30 * 86400000);
        const tx = await call('POST', '/api/transactions', owner, { propertyId: prop.body.id, clientId: web.body.id, price: 600000, status: 'IN_CONTRACT', contractDate: contract.toISOString(), closingDate: new Date().toISOString(), createChecklist: false });
        assert.equal(tx.status, 201, JSON.stringify(tx.body));
        assert.equal((await call('PATCH', `/api/transactions/${tx.body.id}`, owner, { status: 'CLOSED' })).status, 200);

        const rep = await call('GET', '/api/reports/performance', owner);
        assert.equal(rep.status, 200, JSON.stringify(rep.body));
        assert.equal(rep.body.scope, 'team');
        assert.equal(rep.body.totals.closedDeals, 1);
        assert.equal(rep.body.totals.closedVolume, 600000);
        assert.ok(rep.body.totals.avgDaysToClose >= 29 && rep.body.totals.avgDaysToClose <= 31, `about 30 days, got ${rep.body.totals.avgDaysToClose}`);
        const website = rep.body.sources.find((r: any) => r.source === 'Website');
        assert.deepEqual([website.leads, website.closed, website.conversion], [1, 1, 100]);
        assert.ok(rep.body.sources.some((r: any) => r.source === 'Referral' && r.closed === 0));
        assert.equal(rep.body.agents[0].closedDeals, 1);
        assert.equal(rep.body.agents[0].closedVolume, 600000);
        assert.equal((await call('GET', '/api/reports/performance')).status, 401);
    });

    await step('gifts and documents with real records', async () => {
        const g = await call('POST', '/api/gifts', a, { item: 'Champagne', clientId });
        assert.equal(g.status, 201, JSON.stringify(g.body));
        const d = await call('POST', '/api/documents', a, { name: 'Contract', url: 'https://example.com/c.pdf', type: 'CONTRACT', transactionId: txId });
        assert.equal(d.status, 201, JSON.stringify(d.body));
        const list = await call('GET', '/api/documents', a);
        assert.equal(list.body.length, 1);
    });

    await step('AI skills catalogue', async () => {
        const r = await call('GET', '/api/marketing/skills', a);
        assert.equal(r.status, 200);
        assert.ok(r.body.skills.length >= 6);
        const gen = await call('POST', '/api/marketing/generate', a, { type: 'LISTING', audience: 'young professionals', features: 'roof deck', language: 'en' });
        assert.equal(gen.status, 200);
        assert.ok(gen.body.generatedContent.length > 50);
    });

    await step('tenant isolation: brokerage B cannot use A’s records', async () => {
        const read = await call('GET', `/api/clients/${clientId}`, b);
        assert.equal(read.status, 404);
        const tx = await call('POST', '/api/transactions', b, { propertyId, clientId, price: 1 });
        assert.equal(tx.status, 400);
        const offer = await call('POST', '/api/offers', b, { propertyId, clientId, amount: 1 });
        assert.equal(offer.status, 400);
        const appt = await call('POST', '/api/appointments', b, { title: 'x', date: new Date().toISOString(), clientId });
        assert.equal(appt.status, 400);
        const doc = await call('POST', '/api/documents', b, { name: 'x', url: 'https://x.y', transactionId: txId });
        assert.equal(doc.status, 400);
        const gift = await call('POST', '/api/gifts', b, { item: 'x', clientId });
        assert.equal(gift.status, 400);
        const patch = await call('PATCH', `/api/transactions/${txId}`, b, { status: 'FALLEN_THROUGH' });
        assert.equal(patch.status, 404);
        const search = await call('GET', '/api/search?q=pat', b);
        assert.equal(search.body.clients.length, 0);
    });

    await step('public listings page is per brokerage', async () => {
        const none = await call('GET', '/api/properties/public');
        assert.equal(none.status, 400);
        const orgA = await call('GET', '/api/settings/organization', a);
        const orgB = await call('GET', '/api/settings/organization', b);
        assert.ok(orgA.body.slug && orgB.body.slug && orgA.body.slug !== orgB.body.slug);
        const pageA = await call('GET', `/api/properties/public?b=${orgA.body.slug}`);
        assert.equal(pageA.status, 200);
        assert.ok(pageA.body.listings.length >= 1);
        const pageB = await call('GET', `/api/properties/public?b=${orgB.body.slug}`);
        assert.equal(pageB.body.listings.length, 0, 'B must not see A listings');
        const missing = await call('GET', '/api/properties/public?b=does-not-exist');
        assert.equal(missing.status, 404);
    });

    await step('social sign-in cannot join an existing brokerage', async () => {
        const apple = await call('POST', '/api/oauth/apple', undefined, { email: `x-${run}@example.com`, appleId: 'fake' });
        assert.equal(apple.status, 503);
        const g = await call('POST', '/api/oauth/google', undefined, { idToken: 'x', email: `g-${run}@example.com`, googleId: `g-${run}` });
        if (g.status === 200) {
            // dev mode only: new social users get their own brokerage
            const me = await call('GET', '/api/settings/organization', g.body.token);
            const orgA = await call('GET', '/api/settings/organization', a);
            assert.notEqual(me.body.id, orgA.body.id);
        } else {
            assert.equal(g.status, 503);
        }
    });

    await step('security basics: password policy, safe links, headers, httpOnly cookie + CSRF', async () => {
        const weak = await call('POST', '/api/auth/register', undefined, { name: 'W', email: `weak-${run}@smoke.test`, password: '123', orgName: 'Weak' });
        assert.equal(weak.status, 400);
        const js = await call('POST', '/api/properties', a, { address: '3 Bad Ln', city: 'NY', state: 'NY', zip: '10003', price: 1, beds: 1, baths: 1, virtualTourUrl: 'javascript:alert(1)' });
        assert.equal(js.status, 400);
        const res = await fetch(`${API}/api/health`);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(res.headers.get('x-powered-by'), null);
        const forged = await call('GET', '/api/clients', 'eyJhbGciOiJub25lIn0.eyJ1c2VySWQiOiJ4In0.');
        assert.equal(forged.status, 401, 'unsigned tokens are rejected');

        // Verify httpOnly cookie is issued on login and enforces CSRF header on state-changing requests
        const loginRes = await fetch(`${API}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: `alpha-${run}@smoke.test`, password: 'SmokeTest123!' }),
        });
        assert.equal(loginRes.status, 200);
        const setCookie = loginRes.headers.get('set-cookie') || '';
        assert.ok(setCookie.includes('crm_session=') && setCookie.includes('HttpOnly'), 'login sets httpOnly crm_session cookie');
        const cookiePair = setCookie.split(';')[0];

        // Cookie-only GET works
        const cookieGet = await fetch(`${API}/api/clients`, { headers: { Cookie: cookiePair } });
        assert.equal(cookieGet.status, 200);

        // Cookie-only POST without X-CSRF-Protection is blocked (403)
        const csrfBlocked = await fetch(`${API}/api/clients`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
            body: JSON.stringify({ firstName: 'Csrf', lastName: 'Test', email: `csrf-${run}@example.com` }),
        });
        assert.equal(csrfBlocked.status, 403, 'cookie-only POST without CSRF header is rejected');

        // Cookie-only POST with X-CSRF-Protection succeeds (201)
        const csrfAllowed = await fetch(`${API}/api/clients`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookiePair, 'X-CSRF-Protection': '1' },
            body: JSON.stringify({ firstName: 'Csrf', lastName: 'Allowed', email: `csrf-ok-${run}@example.com` }),
        });
        assert.equal(csrfAllowed.status, 201, 'cookie-only POST with X-CSRF-Protection header succeeds');

        // Logout clears the cookie
        const logoutRes = await fetch(`${API}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookiePair, 'X-CSRF-Protection': '1' } });
        assert.equal(logoutRes.status, 200);
        assert.ok((logoutRes.headers.get('set-cookie') || '').includes('crm_session=;'), 'logout clears crm_session cookie');
    });

    await step('real file upload: public listing photos, reordering, private documents & cleanup', async () => {
        // 1x1 transparent PNG
        const pngBytes = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
            'base64',
        );
        const form = new FormData();
        form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'photo1.png');
        form.append('visibility', 'PUBLIC');

        const up1 = await fetch(`${API}/api/uploads`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${a}` },
            body: form,
        });
        assert.equal(up1.status, 201);
        const up1Body = await up1.json();
        assert.ok(up1Body.storageKey && up1Body.url.includes('/api/uploads/public/'));

        // Public image is directly fetchable without auth
        const pubFetch = await fetch(up1Body.url);
        assert.equal(pubFetch.status, 200);
        assert.equal(pubFetch.headers.get('content-type'), 'image/png');

        // Attach photo 1 & photo 2 to listing and test reorder
        const m1 = await call('POST', '/api/media', a, {
            url: up1Body.url,
            storageKey: up1Body.storageKey,
            sizeBytes: up1Body.sizeBytes,
            mimeType: up1Body.mimeType,
            type: 'image',
            propertyId,
        });
        assert.equal(m1.status, 201);

        const m2 = await call('POST', '/api/media', a, {
            url: 'https://example.com/second.jpg',
            type: 'image',
            propertyId,
        });
        assert.equal(m2.status, 201);

        const reordered = await call('PATCH', '/api/media/reorder', a, {
            propertyId,
            orderedIds: [m2.body.id, m1.body.id],
        });
        assert.equal(reordered.status, 200);
        assert.equal(reordered.body[0].id, m2.body.id);

        // Delete media 1 and verify underlying public file is cleaned up
        const delMedia = await call('DELETE', `/api/media/${m1.body.id}`, a);
        assert.equal(delMedia.status, 200);
        const pubAfterDel = await fetch(up1Body.url);
        assert.equal(pubAfterDel.status, 404, 'deleted media cleans up underlying stored file');

        // Private PDF document upload
        const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');
        const docForm = new FormData();
        docForm.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'contract.pdf');
        docForm.append('visibility', 'PRIVATE');

        const upDoc = await fetch(`${API}/api/uploads`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${a}` },
            body: docForm,
        });
        assert.equal(upDoc.status, 201);
        const upDocBody = await upDoc.json();

        // Raw private URL without signature is rejected (403)
        const rawPriv = await fetch(upDocBody.url);
        assert.equal(rawPriv.status, 403, 'unsigned private file access is rejected');

        const docRec = await call('POST', '/api/documents', a, {
            name: 'Signed Contract.pdf',
            url: upDocBody.url,
            storageKey: upDocBody.storageKey,
            sizeBytes: upDocBody.sizeBytes,
            mimeType: upDocBody.mimeType,
            type: 'CONTRACT',
            transactionId: txId,
        });
        assert.equal(docRec.status, 201);

        // Other brokerage cannot request view-url
        const crossOrgView = await call('GET', `/api/documents/${docRec.body.id}/view-url`, b);
        assert.equal(crossOrgView.status, 404);

        // Authorized agent gets a signed 10-minute URL that serves the PDF
        const viewUrlRes = await call('GET', `/api/documents/${docRec.body.id}/view-url`, a);
        assert.equal(viewUrlRes.status, 200);
        const signedFetch = await fetch(viewUrlRes.body.url);
        assert.equal(signedFetch.status, 200);
        assert.equal(signedFetch.headers.get('content-type'), 'application/pdf');

        // Deleting the document removes the underlying stored file
        const delDoc = await call('DELETE', `/api/documents/${docRec.body.id}`, a);
        assert.equal(delDoc.status, 200);
        const signedAfterDel = await fetch(viewUrlRes.body.url);
        assert.equal(signedAfterDel.status, 404, 'deleted document cleans up underlying stored file');
    });

    await step('automated lead routing: round-robin rule, simulator, and agent availability', async () => {
        // Create a ROUND_ROBIN rule for Open House inquiries
        const ruleRes = await call('POST', '/api/settings/lead-routing', a, {
            name: 'Open House Round Robin',
            source: 'Open House',
            strategy: 'ROUND_ROBIN',
        });
        assert.equal(ruleRes.status, 201);
        const ruleId = ruleRes.body.id;

        // List rules
        const listRes = await call('GET', '/api/settings/lead-routing', a);
        assert.equal(listRes.status, 200);
        assert.equal(listRes.body.length, 1);

        // Dry-run simulator matches our rule
        const simRes = await call('POST', '/api/settings/lead-routing/test', a, {
            source: 'Open House',
            city: 'New York',
            price: 1000000,
        });
        assert.equal(simRes.status, 200);
        assert.equal(simRes.body.matchedRuleId, ruleId);
        assert.equal(simRes.body.strategyUsed, 'ROUND_ROBIN');

        // Cross-org isolation on routing rule
        const crossDel = await call('DELETE', `/api/settings/lead-routing/${ruleId}`, b);
        assert.equal(crossDel.status, 404);

        // Delete rule
        const delRule = await call('DELETE', `/api/settings/lead-routing/${ruleId}`, a);
        assert.equal(delRule.status, 200);
    });

    await step('email notification preferences persistence', async () => {
        const getPrefs = await call('GET', '/api/settings/notifications', a);
        assert.equal(getPrefs.status, 200);
        assert.equal(getPrefs.body.emailNewClient, true);
        assert.equal(getPrefs.body.emailTaskOverdue, true);

        const patchPrefs = await call('PATCH', '/api/settings/notifications', a, {
            emailNewClient: false,
            emailTaskOverdue: false,
            digestFrequency: 'realtime',
        });
        assert.equal(patchPrefs.status, 200);
        assert.equal(patchPrefs.body.emailNewClient, false);
        assert.equal(patchPrefs.body.emailTaskOverdue, false);
        assert.equal(patchPrefs.body.digestFrequency, 'realtime');

        const verifyPrefs = await call('GET', '/api/settings/notifications', a);
        assert.equal(verifyPrefs.status, 200);
        assert.equal(verifyPrefs.body.emailNewClient, false);
    });

    await step('custom public page slug, redirect history, and brand color', async () => {
        const orgRes = await call('GET', '/api/settings/organization', a);
        assert.equal(orgRes.status, 200);
        const oldSlug = orgRes.body.slug;
        assert.ok(oldSlug, 'organization has initial slug');

        const newSlug = `alpha-custom-${run}`;
        const patchOrg = await call('PATCH', '/api/settings/organization', a, {
            slug: newSlug,
            brandColor: '#C5A059',
        });
        assert.equal(patchOrg.status, 200);
        assert.equal(patchOrg.body.slug, newSlug);
        assert.equal(patchOrg.body.brandColor, '#C5A059');

        // Old slug still resolves via OrgSlugHistory and returns canonicalSlug
        const oldFetch = await call('GET', `/api/properties/public?b=${encodeURIComponent(oldSlug)}`);
        assert.equal(oldFetch.status, 200);
        assert.equal(oldFetch.body.organization.slug, newSlug);
        assert.equal(oldFetch.body.redirectedFrom, oldSlug);
        assert.equal(oldFetch.body.canonicalSlug, newSlug);

        // Another brokerage cannot claim the active or historical slug
        const stealActive = await call('PATCH', '/api/settings/organization', b, { slug: newSlug });
        assert.equal(stealActive.status, 409, 'cannot claim active slug of another brokerage');
        const stealHistory = await call('PATCH', '/api/settings/organization', b, { slug: oldSlug });
        assert.equal(stealHistory.status, 409, 'cannot claim historical slug of another brokerage');
    });

    await step('CSV bulk import for clients and properties (create, skip duplicate, update duplicate)', async () => {
        const cImport1 = await call('POST', '/api/clients/import', a, {
            onDuplicate: 'skip',
            rows: [
                { fullName: 'Jordan Taylor', email: `jordan-${run}@example.com`, phone: '212-555-0191', type: 'BUYER', budget: '$1.8M' },
                { firstName: 'Casey', lastName: 'Morgan', email: `casey-${run}@example.com`, type: 'SELLER' },
            ],
        });
        assert.equal(cImport1.status, 200);
        assert.equal(cImport1.body.created, 2);
        assert.equal(cImport1.body.skipped, 0);

        // Re-importing with onDuplicate='skip' skips both
        const cImportSkip = await call('POST', '/api/clients/import', a, {
            onDuplicate: 'skip',
            rows: [{ fullName: 'Jordan Taylor', email: `jordan-${run}@example.com`, budget: '$2.2M' }],
        });
        assert.equal(cImportSkip.status, 200);
        assert.equal(cImportSkip.body.created, 0);
        assert.equal(cImportSkip.body.skipped, 1);

        // Re-importing with onDuplicate='update' updates existing
        const cImportUpdate = await call('POST', '/api/clients/import', a, {
            onDuplicate: 'update',
            rows: [{ fullName: 'Jordan Taylor', email: `jordan-${run}@example.com`, budget: '$2.2M' }],
        });
        assert.equal(cImportUpdate.status, 200);
        assert.equal(cImportUpdate.body.updated, 1);

        // Property bulk import
        const pImport1 = await call('POST', '/api/properties/import', a, {
            onDuplicate: 'skip',
            rows: [
                { address: '15 Central Park West Apt 18B', city: 'New York', state: 'NY', zip: '10023', price: '$6,500,000', beds: 3, baths: 3.5, sqft: '2,900', mlsNumber: `MLS-${run}-1` },
            ],
        });
        assert.equal(pImport1.status, 200);
        assert.equal(pImport1.body.created, 1);

        const pImportDup = await call('POST', '/api/properties/import', a, {
            onDuplicate: 'skip',
            rows: [
                { address: '15 Central Park West Apt 18B', city: 'New York', state: 'NY', zip: '10023', price: '6700000', mlsNumber: `MLS-${run}-1` },
            ],
        });
        assert.equal(pImportDup.status, 200);
        assert.equal(pImportDup.body.skipped, 1);
    });

    await step('archive client hides it from the list', async () => {
        const r = await call('DELETE', `/api/clients/${clientId}`, a);
        assert.equal(r.status, 200);
        const list = await call('GET', '/api/clients?q=pat', a);
        assert.equal(list.body.total, 0);
    });

    await step('audit trail covers listings, offers, appointments and documents (no secrets in it)', async () => {
        const sec = await register('audit');
        const prop = await call('POST', '/api/properties', sec, { address: '1 Audit St', city: 'New York', state: 'NY', zip: '10001', price: 500000, beds: 1, baths: 1 });
        assert.equal(prop.status, 201, JSON.stringify(prop.body));
        const pid = prop.body.id as string;
        assert.equal((await call('PATCH', `/api/properties/${pid}`, sec, { price: 510000 })).status, 200);
        const cl = await call('POST', '/api/clients', sec, { firstName: 'Audit', lastName: `Buyer${run}` });
        assert.equal(cl.status, 201, JSON.stringify(cl.body));
        const off = await call('POST', '/api/offers', sec, { amount: 480000, propertyId: pid, clientId: cl.body.id });
        assert.equal(off.status, 201, JSON.stringify(off.body));
        assert.equal((await call('PATCH', `/api/offers/${off.body.id}`, sec, { status: 'REJECTED' })).status, 200);
        const ap = await call('POST', '/api/appointments', sec, { title: 'Audit showing', type: 'SHOWING', date: new Date(Date.now() + 7200000).toISOString() });
        assert.equal(ap.status, 201, JSON.stringify(ap.body));
        assert.equal((await call('PATCH', `/api/appointments/${ap.body.id}`, sec, { status: 'CONFIRMED' })).status, 200);
        assert.equal((await call('DELETE', `/api/appointments/${ap.body.id}`, sec)).status, 200);
        const doc = await call('POST', '/api/documents', sec, { name: 'Audit doc', url: 'https://example.com/secret-link-token-123', type: 'OTHER' });
        assert.equal(doc.status, 201, JSON.stringify(doc.body));
        assert.equal((await call('PATCH', `/api/documents/${doc.body.id}`, sec, { name: 'Audit doc renamed' })).status, 200);
        assert.equal((await call('DELETE', `/api/documents/${doc.body.id}`, sec)).status, 200);
        assert.equal((await call('DELETE', `/api/properties/${pid}`, sec)).status, 200);

        const log = await call('GET', '/api/settings/organization/audit-log', sec);
        assert.equal(log.status, 200);
        const actions = new Set<string>(log.body.logs.map((l: any) => l.action));
        for (const want of ['CREATE_PROPERTY', 'UPDATE_PROPERTY', 'WITHDRAW_PROPERTY', 'CREATE_OFFER', 'UPDATE_OFFER',
            'CREATE_APPOINTMENT', 'UPDATE_APPOINTMENT', 'DELETE_APPOINTMENT', 'CREATE_DOCUMENT', 'UPDATE_DOCUMENT', 'DELETE_DOCUMENT']) {
            assert.ok(actions.has(want), `audit log is missing ${want}`);
        }
        const upd = log.body.logs.find((l: any) => l.action === 'UPDATE_PROPERTY');
        assert.deepEqual(JSON.parse(upd.before), { price: 500000 });
        assert.deepEqual(JSON.parse(upd.after), { price: 510000 });
        assert.ok(!JSON.stringify(log.body.logs).includes('secret-link-token-123'), 'document links must never be written to the audit trail');
    });

    await step('language: saved per user, validated, and notifications follow it; every message exists in all 4 languages', async () => {
        // Catalog completeness (pure functions, no server needed)
        for (const lang of LANGS) {
            const e = EMAIL[lang];
            for (const text of [e.footerNote, e.reset.subject, e.reset.body('Ana'), e.verify.title('Ana'), e.invite.subject('Org'), e.invite.body('A', 'Org', 'Agent'), e.notification.greeting('Ana'), e.notification.button]) {
                assert.ok(text && !text.includes('undefined'), `${lang}: empty or broken email text`);
            }
            for (const key of ['dealStatus', 'appointmentUpcoming', 'taskOverdue', 'appointmentScheduled', 'clientAssigned', 'payoutApproved', 'payoutReturned', 'offerReceived', 'offerStatus', 'leadInquiry', 'referralReceived'] as const) {
                const n = notificationText(lang, key, { status: 'ACCEPTED', title: 'T', who: 'W', where: 'H', date: new Date(), name: 'N', amount: 1000, address: 'A', isNew: true });
                assert.ok(n.title && n.message && !`${n.title}${n.message}`.includes('undefined'), `${lang}/${key}: empty or broken notification`);
            }
        }

        // The language chosen at sign-up is stored, and can be changed and read back
        const reg = await call('POST', '/api/auth/register', undefined, { name: 'Lang Owner', email: `lang-${run}@smoke.test`, password: 'SmokeTest123!', orgName: `Lang Realty ${run}`, language: 'es' });
        assert.equal(reg.status, 201, JSON.stringify(reg.body));
        const tok = reg.body.token as string;
        assert.equal((await call('GET', '/api/settings/profile', tok)).body.preferredLanguage, 'es');
        assert.equal((await call('PATCH', '/api/settings/profile', tok, { preferredLanguage: 'fr' })).status, 400, 'unsupported language is refused');
        const plain = await register('langdefault');
        assert.equal((await call('GET', '/api/settings/profile', plain)).body.preferredLanguage, 'en', 'default stays English');

        // In-app notifications are worded in the recipient's language
        const latestTitle = async (token: string) => {
            const r = await call('GET', '/api/notifications?limit=1', token);
            assert.equal(r.status, 200);
            return r.body.notifications[0]?.title as string;
        };
        const schedule = async (token: string) => {
            const r = await call('POST', '/api/appointments', token, { title: 'Lang showing', type: 'SHOWING', date: new Date(Date.now() + 86400000).toISOString(), force: true });
            assert.equal(r.status, 201, JSON.stringify(r.body));
        };
        await schedule(tok);
        assert.equal(await latestTitle(tok), 'Cita programada');
        assert.equal((await call('PATCH', '/api/settings/profile', tok, { preferredLanguage: 'zh-CN' })).status, 200);
        await schedule(tok);
        assert.equal(await latestTitle(tok), '预约已创建');
        assert.equal((await call('PATCH', '/api/settings/profile', tok, { preferredLanguage: 'zh-TW' })).status, 200);
        await schedule(tok);
        assert.equal(await latestTitle(tok), '預約已建立');
        await schedule(plain);
        assert.equal(await latestTitle(plain), 'Appointment scheduled');
    });

    // Security policy: the settings are saved AND enforced (session length, password rules, sign-out on password change, expiry).
    // Needs DATABASE_URL and JWT_SECRET (to mint an older token and to back-date a password change).
    await step('login alerts: new devices are remembered and the switch is saved on the profile', async () => {
        await register('alerts');
        const email = `alerts-${run}@smoke.test`;
        const login = (ua: string) => fetch(`${API}/api/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': ua },
            body: JSON.stringify({ email, password: 'SmokeTest123!' }),
        });
        const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
        const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
        const first = await login(chrome);
        assert.equal(first.status, 200);
        const token = (await first.json()).token as string;
        await login(chrome);
        await login(iphone);
        await new Promise((r) => setTimeout(r, 300)); // the device is recorded after the response
        const row = await db().user.findUnique({ where: { email }, select: { knownDevices: true } });
        assert.equal((row!.knownDevices as string[]).length, 2, 'same browser twice counts once, the phone is new');

        const prof = await call('GET', '/api/settings/profile', token);
        assert.equal(prof.body.loginAlerts, true, 'alerts are on by default');
        assert.equal((await call('PATCH', '/api/settings/profile', token, { loginAlerts: false })).status, 200);
        assert.equal((await call('GET', '/api/settings/profile', token)).body.loginAlerts, false);
    });

    await step('two-factor authentication: setup, sign-in with a code or recovery code, no replay, turning it off', async () => {
        // RFC 6238 test vector (SHA-1, T = 59 s → step 1)
        assert.equal(totpAt(base32Encode(Buffer.from('12345678901234567890')), 1), '287082');

        const owner = await register('twofa');
        const email = `twofa-${run}@smoke.test`;
        const password = 'SmokeTest123!';
        const setup = await call('POST', '/api/settings/2fa/setup', owner);
        assert.equal(setup.status, 200, JSON.stringify(setup.body));
        assert.ok(setup.body.otpauthUrl.startsWith('otpauth://totp/'));
        const secret = setup.body.secret as string;
        assert.equal((await call('POST', '/api/settings/2fa/enable', owner, { code: '000000' })).status, 400);
        const step0 = currentStep();
        const en = await call('POST', '/api/settings/2fa/enable', owner, { code: totpAt(secret, step0) });
        assert.equal(en.status, 200, JSON.stringify(en.body));
        assert.equal(en.body.recoveryCodes.length, 10);
        const row = await db().user.findUnique({ where: { email }, select: { totpSecret: true, totpRecoveryCodes: true } });
        assert.ok(row!.totpSecret && !row!.totpSecret.includes(secret), 'secret is stored encrypted');
        assert.ok(!(row!.totpRecoveryCodes as string[]).includes(en.body.recoveryCodes[0]), 'recovery codes are stored hashed');

        // Password alone no longer signs in
        const first = await call('POST', '/api/auth/login', undefined, { email, password });
        assert.equal(first.status, 200);
        assert.equal(first.body.twoFactorRequired, true);
        assert.equal(first.body.token, undefined, 'no session before the code');
        assert.equal((await call('GET', '/api/settings/profile', first.body.challenge)).status, 401, 'a challenge is not a session token');
        assert.equal((await call('POST', '/api/auth/login/2fa', undefined, { challenge: first.body.challenge, code: '000000' })).status, 401);
        assert.equal((await call('POST', '/api/auth/login/2fa', undefined, { challenge: first.body.challenge, code: totpAt(secret, step0) })).status, 401, 'a used code cannot be replayed');
        const ok = await call('POST', '/api/auth/login/2fa', undefined, { challenge: first.body.challenge, code: totpAt(secret, step0 + 1) });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.ok(ok.body.token);

        // Recovery code works once
        const rc = en.body.recoveryCodes[3] as string;
        const second = await call('POST', '/api/auth/login', undefined, { email, password });
        assert.equal((await call('POST', '/api/auth/login/2fa', undefined, { challenge: second.body.challenge, code: rc.toLowerCase() })).status, 200);
        assert.equal((await call('POST', '/api/auth/login/2fa', undefined, { challenge: second.body.challenge, code: rc })).status, 401, 'a recovery code is one-time');
        assert.equal((await call('GET', '/api/settings/2fa', owner)).body.recoveryCodesLeft, 9);

        // An agent cannot reset someone else's 2FA; turning it off needs the password
        const agent = await joinOrg(owner, 'twofa-agent', 'AGENT');
        const me = await db().user.findUnique({ where: { email }, select: { id: true } });
        assert.equal((await call('POST', `/api/settings/2fa/users/${me!.id}/reset`, agent.token)).status, 403);
        assert.equal((await call('POST', '/api/settings/2fa/disable', owner, { password: 'wrong-password', code: en.body.recoveryCodes[5] })).status, 400);
        assert.equal((await call('POST', '/api/settings/2fa/disable', owner, { password, code: en.body.recoveryCodes[5] })).status, 200);
        const plain = await call('POST', '/api/auth/login', undefined, { email, password });
        assert.ok(plain.body.token, 'password alone works again once 2FA is off');
    });

    await step('IP whitelist: validation, no self-lockout, sign-in and API refused from other networks', async () => {
        const owner = await register('ipallow');
        const email = `ipallow-${run}@smoke.test`;
        const sec = await call('GET', '/api/settings/security', owner);
        assert.equal(sec.status, 200);
        assert.deepEqual(sec.body.ipAllowlist, []);
        const myIp = sec.body.yourIp as string;
        assert.ok(myIp, 'the page can show the caller their IP');

        assert.equal((await call('PATCH', '/api/settings/security', owner, { ipAllowlist: ['not-an-ip'] })).body.code, 'INVALID_IP');
        assert.equal((await call('PATCH', '/api/settings/security', owner, { ipAllowlist: ['10.0.0.0/33'] })).body.code, 'INVALID_IP');
        const lock = await call('PATCH', '/api/settings/security', owner, { ipAllowlist: ['203.0.113.7'] });
        assert.equal(lock.status, 400);
        assert.equal(lock.body.code, 'WOULD_LOCK_OUT', 'an admin cannot lock themselves out');
        const ok = await call('PATCH', '/api/settings/security', owner, { ipAllowlist: [myIp, '203.0.113.0/24', '2001:db8::/32', myIp] });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.deepEqual(ok.body.ipAllowlist, [myIp, '203.0.113.0/24', '2001:db8::/32'], 'entries are normalized and de-duplicated');
        assert.equal((await call('GET', '/api/settings/profile', owner)).status, 200, 'still works from an allowed address');

        // Simulate the brokerage being restricted to another network
        const me = await db().user.findUnique({ where: { email }, select: { orgId: true } });
        await db().organization.update({ where: { id: me!.orgId }, data: { ipAllowlist: ['203.0.113.0/24'] } });
        const login = await call('POST', '/api/auth/login', undefined, { email, password: 'SmokeTest123!' });
        assert.equal(login.status, 403);
        assert.equal(login.body.code, 'IP_NOT_ALLOWED');
        await db().organization.update({ where: { id: me!.orgId }, data: { ipAllowlist: [] } });
        const agent = await joinOrg(owner, 'ipallow-agent', 'AGENT');
        await db().organization.update({ where: { id: me!.orgId }, data: { ipAllowlist: ['203.0.113.0/24'] } });
        const blocked = await call('GET', '/api/settings/profile', agent.token);
        assert.equal(blocked.status, 403, 'API requests are refused from other networks');
        assert.equal(blocked.body.code, 'IP_NOT_ALLOWED');
        await db().organization.update({ where: { id: me!.orgId }, data: { ipAllowlist: [] } });
    });

    await step('error messages follow the caller\'s language; every fixed message is translated or marked developer-only', async () => {
        const owner = await register('i18nerr');
        const raw = (path: string, headers: Record<string, string>, method = 'GET', body?: unknown) => fetch(`${API}${path}`, {
            method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner}`, ...headers },
            body: body === undefined ? undefined : JSON.stringify(body),
        }).then(async (r) => ({ status: r.status, body: await r.json() }));

        const en = await raw('/api/transactions/no-such-deal', {});
        assert.equal(en.status, 404);
        assert.equal(en.body.error, 'Transaction not found', 'English by default');
        assert.equal((await raw('/api/transactions/no-such-deal', { 'X-Lang': 'zh-CN' })).body.error, '找不到该交易');
        assert.equal((await raw('/api/transactions/no-such-deal', { 'X-Lang': 'zh-TW' })).body.error, '找不到該交易');
        // The language saved on the account is used when the request does not say
        assert.equal((await call('PATCH', '/api/settings/profile', owner, { preferredLanguage: 'zh-TW' })).status, 200);
        assert.equal((await raw('/api/transactions/no-such-deal', {})).body.error, '找不到該交易');
        assert.equal((await raw('/api/transactions/no-such-deal', { 'X-Lang': 'en' })).body.error, 'Transaction not found', 'X-Lang wins over the account');
        // A message with values (pattern) and a signed-out request
        const bad = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lang': 'es' }, body: JSON.stringify({ email: `nobody-${run}@smoke.test`, password: 'x' }) });
        assert.equal((await bad.json()).error, 'Correo o contraseña incorrectos');
        const signedOut = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': 'zh-TW,zh;q=0.9' }, body: JSON.stringify({ email: `nobody-${run}@smoke.test`, password: 'x' }) });
        assert.equal((await signedOut.json()).error, '信箱或密碼不正確', 'signed out: the browser language is the fallback');
        const { translateError, ERROR_TEXT, DEV_ONLY_ERRORS } = await import('../src/lib/errorMessages');
        assert.equal(translateError('Password must be at least 12 characters', 'zh-CN'), '密码至少需要 12 个字符');
        assert.equal(translateError('Some new message', 'es'), 'Some new message', 'unknown text passes through');

        // Guard: every fixed error string in the routes is translated (all 3 languages) or deliberately English
        const fs = await import('fs');
        const path = await import('path');
        const files: string[] = [];
        const walk = (d: string) => { for (const f of fs.readdirSync(d)) { const full = path.join(d, f); if (fs.statSync(full).isDirectory()) walk(full); else if (f.endsWith('.ts')) files.push(full); } };
        walk(path.join(__dirname, '..', 'src'));
        const missing: string[] = [];
        for (const f of files) {
            const text = fs.readFileSync(f, 'utf8');
            const rx = /error: '([^']+)'|error: "([^"]+)"/g;
            let m: RegExpExecArray | null;
            while ((m = rx.exec(text)) !== null) {
                const msg = m[1] ?? m[2];
                if (!ERROR_TEXT[msg] && DEV_ONLY_ERRORS.indexOf(msg) === -1 && missing.indexOf(msg) === -1) missing.push(msg);
            }
        }
        assert.deepEqual(missing, [], 'add these to backend/src/lib/errorMessages.ts');
        for (const [k, v] of Object.entries(ERROR_TEXT)) assert.ok(v.length === 3 && v.every((t) => t && t.trim()), `incomplete translation: ${k}`);
    });

    await step('standard closing-checklist titles follow the agent\'s language; custom titles stay as typed', async () => {
        const owner = await register('cltitles');
        assert.equal((await call('PATCH', '/api/settings/profile', owner, { preferredLanguage: 'zh-CN' })).status, 200);
        const prop = await call('POST', '/api/properties', owner, { address: '9 Title Pl', city: 'New York', state: 'NY', zip: '10009', price: 500000, beds: 1, baths: 1 });
        const client = await call('POST', '/api/clients', owner, { firstName: 'Lang', lastName: `Buyer${run}` });
        const tx = await call('POST', '/api/transactions', owner, { propertyId: prop.body.id, clientId: client.body.id, price: 500000, status: 'IN_CONTRACT', contractDate: new Date().toISOString(), closingDate: new Date(Date.now() + 30 * 86400000).toISOString() });
        assert.equal(tx.status, 201, JSON.stringify(tx.body));
        const tasks = await db().task.findMany({ where: { linkedTransactionId: tx.body.id }, select: { title: true } });
        assert.ok(tasks.length >= 8);
        assert.ok(tasks.some((t) => t.title === '安排验房'), 'standard titles in Chinese');
        assert.ok(!tasks.some((t) => t.title === 'Schedule home inspection'));

        const tpl = await fetch(`${API}/api/settings/checklist-template`, { headers: { Authorization: `Bearer ${owner}`, 'X-Lang': 'es' } }).then((r) => r.json());
        assert.equal(tpl.isStandard, true);
        assert.ok(tpl.items.some((i: any) => i.title === 'Programar la inspección de la vivienda'), 'template editor shows the standard list in the reader\'s language');

        // A custom template keeps its own wording
        assert.equal((await call('PUT', '/api/settings/checklist-template', owner, { items: [{ title: 'Schedule home inspection', anchor: 'CONTRACT', offsetDays: 3, priority: 'HIGH' }] })).status, 200);
        const tx2 = await call('POST', '/api/transactions', owner, { propertyId: prop.body.id, clientId: client.body.id, price: 510000, status: 'IN_CONTRACT', contractDate: new Date().toISOString() });
        const t2 = await db().task.findMany({ where: { linkedTransactionId: tx2.body.id }, select: { title: true } });
        assert.deepEqual(t2.map((t) => t.title), ['Schedule home inspection']);
    });

    await step('notifications are shown in the reader\'s current language (new and older ones)', async () => {
        const owner = await register('notiflang');
        const me = await db().user.findUnique({ where: { email: `notiflang-${run}@smoke.test` }, select: { id: true, orgId: true } });
        // New style: catalog key saved with the notification
        await db().notification.create({ data: { userId: me!.id, orgId: me!.orgId, type: 'TRANSACTION_UPDATE', title: 'Deal status updated', message: 'Deal moved to in contract.', metadata: JSON.stringify({ i18n: { key: 'dealStatus', params: { status: 'IN_CONTRACT' } } }) } });
        // Older style: English text only
        await db().notification.create({ data: { userId: me!.id, orgId: me!.orgId, type: 'COMMISSION_PAID', title: 'Payout approved', message: 'Your commission payout of $12,500 was approved.' } });
        await db().notification.create({ data: { userId: me!.id, orgId: me!.orgId, type: 'SYSTEM', title: 'Something custom', message: 'Free text stays as is.' } });
        const read = (lang: string) => fetch(`${API}/api/notifications`, { headers: { Authorization: `Bearer ${owner}`, 'X-Lang': lang } }).then((r) => r.json());
        const zh = await read('zh-CN');
        const titles = zh.notifications.map((n: any) => n.title);
        assert.ok(titles.includes('交易状态已更新'), JSON.stringify(titles));
        assert.ok(zh.notifications.some((n: any) => n.message === '交易已进入“合同中”状态。'));
        assert.ok(zh.notifications.some((n: any) => n.title === '佣金发放已批准' && n.message.includes('$12,500')), 'older English rows are translated');
        assert.ok(titles.includes('Something custom'), 'unknown text passes through');
        const es = await read('es');
        assert.ok(es.notifications.some((n: any) => n.title === 'Estado de la operación actualizado'));
        const en = await read('en');
        assert.ok(en.notifications.some((n: any) => n.title === 'Deal status updated'));
        assert.equal(zh.unreadCount, 3);
    });

    await step('Google sign-in: auto-link a verified email, refuse unverified, 2FA and deactivation still apply, link / unlink in settings', async () => {
        const g = (body: Record<string, unknown>) => call('POST', '/api/oauth/google', undefined, { idToken: 'dev', ...body });
        // Existing password account + Google with the same verified email → linked automatically, same account
        const owner = await register('glink');
        const email = `glink-${run}@smoke.test`;
        const ownerOrg = (await call('GET', '/api/settings/organization', owner)).body.id;
        const linked = await g({ email: email.toUpperCase(), googleId: `g-link-${run}`, emailVerified: true });
        if (linked.status === 503) return; // a real GOOGLE_CLIENT_ID is configured: the dev-mode identity is (correctly) refused
        assert.equal(linked.status, 200, JSON.stringify(linked.body));
        assert.equal(linked.body.user.email, email, 'signed into the existing account (email match is case-insensitive)');
        assert.equal((await call('GET', '/api/settings/organization', linked.body.token)).body.id, ownerOrg);
        const row = await db().user.findUnique({ where: { email }, select: { googleId: true, id: true } });
        assert.equal(row!.googleId, `g-link-${run}`);
        assert.ok(await db().auditLog.findFirst({ where: { userId: row!.id, action: 'LINK_GOOGLE' } }), 'the automatic link is audited');
        // Signing in again with the linked Google account works without the email check
        assert.equal((await g({ email: 'whatever@example.com', googleId: `g-link-${run}` })).status, 200);

        // Unverified email for an existing account → refused, nothing linked
        await register('gunver');
        const unver = await g({ email: `gunver-${run}@smoke.test`, googleId: `g-unver-${run}`, emailVerified: false });
        assert.equal(unver.status, 409);
        assert.equal((await db().user.findUnique({ where: { email: `gunver-${run}@smoke.test` }, select: { googleId: true } }))!.googleId, null);

        // New email → its own brokerage, no password (social-only)
        const fresh = await g({ email: `gnew-${run}@example.com`, googleId: `g-new-${run}`, name: 'Gina New' });
        assert.equal(fresh.status, 200);
        assert.notEqual((await call('GET', '/api/settings/organization', fresh.body.token)).body.id, ownerOrg);
        const social = await call('GET', '/api/settings/social', fresh.body.token);
        assert.deepEqual([social.body.google, social.body.hasPassword], [true, false]);
        const unlinkSolo = await call('DELETE', '/api/settings/social/google', fresh.body.token);
        assert.equal(unlinkSolo.status, 400, 'a social-only account cannot unlink its only way in');
        assert.equal(unlinkSolo.body.code, 'NEEDS_PASSWORD');

        // 2FA still applies to Google sign-in
        await db().user.update({ where: { email }, data: { totpEnabled: true, totpSecret: 'x' } });
        const twoFa = await g({ email, googleId: `g-link-${run}` });
        assert.equal(twoFa.body.twoFactorRequired, true);
        assert.equal(twoFa.body.token, undefined);
        await db().user.update({ where: { email }, data: { totpEnabled: false, totpSecret: null } });

        // Link / unlink from Settings while signed in
        const other = await register('glink2');
        assert.equal((await call('POST', '/api/settings/social/google', other, { idToken: 'dev', email: 'x@example.com', googleId: `g-link-${run}` })).status, 409, 'a Google account linked to someone else is refused');
        assert.equal((await call('POST', '/api/settings/social/google', other, { idToken: 'dev', email: 'y@example.com', googleId: `g-link2-${run}` })).status, 200);
        assert.equal((await call('GET', '/api/settings/social', other)).body.google, true);
        assert.equal((await call('DELETE', '/api/settings/social/google', other)).status, 200, 'an account with a password can unlink');
        assert.equal((await call('GET', '/api/settings/social', other)).body.google, false);

        // Deactivated accounts cannot get in through Google either
        await db().user.update({ where: { email }, data: { isActive: false } });
        assert.equal((await g({ email, googleId: `g-link-${run}` })).status, 403);
        await db().user.update({ where: { email }, data: { isActive: true } });

        // Apple stays unavailable until it is configured
        assert.equal((await call('POST', '/api/oauth/apple', undefined, { identityToken: 'x' })).status, 503);
    });

    await step('calendar subscription link: private ICS feed of my appointments, revocable', async () => {
        const me = await register('icsfeed');
        const ap = await call('POST', '/api/appointments', me, { title: 'Feed showing, 2BR', type: 'SHOWING', date: new Date(Date.now() + 86400000).toISOString(), location: '1 Main St' });
        assert.equal(ap.status, 201, JSON.stringify(ap.body));
        assert.equal((await call('GET', '/api/settings/calendar-feed', me)).body.active, false);
        const created = await call('POST', '/api/settings/calendar-feed', me);
        assert.equal(created.status, 200);
        const path = new URL(created.body.url).pathname;
        assert.match(path, /^\/api\/calendar\/[a-f0-9]{64}\.ics$/);
        const feed = await fetch(`${API}${path}`);
        assert.equal(feed.status, 200);
        assert.match(feed.headers.get('content-type') || '', /text\/calendar/);
        const ics = await feed.text();
        assert.ok(ics.startsWith('BEGIN:VCALENDAR') && ics.includes('BEGIN:VEVENT'), 'a calendar with the event');
        assert.ok(ics.includes('SUMMARY:Feed showing\\, 2BR'), 'title escaped per RFC 5545');
        // Only a hash is stored
        const row = await db().user.findFirst({ where: { email: `icsfeed-${run}@smoke.test` }, select: { calendarFeedTokenHash: true } });
        assert.ok(row!.calendarFeedTokenHash && !created.body.url.includes(row!.calendarFeedTokenHash));
        // A new link replaces the old one; revoking turns it off
        const again = await call('POST', '/api/settings/calendar-feed', me);
        assert.equal((await fetch(`${API}${path}`)).status, 404, 'the old link stops working');
        assert.equal((await call('DELETE', '/api/settings/calendar-feed', me)).status, 200);
        assert.equal((await fetch(`${API}${new URL(again.body.url).pathname}`)).status, 404, 'revoked');
        assert.equal((await fetch(`${API}/api/calendar/not-a-token.ics`)).status, 404);
    });

    await step('Google Calendar push: connect, create / change / cancel / delete reach the calendar, disconnect', async () => {
        const me = await register('gcalpush');
        const until = async (check: () => Promise<boolean>) => { for (let i = 0; i < 30; i++) { if (await check()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
        const events = async () => (await call('GET', '/api/calendar-sync/fake-events', me)).body as { id: string; summary: string }[];
        const status0 = (await call('GET', '/api/calendar-sync', me)).body;
        if (!status0.available) return; // a real Google client secret is configured here: the fake calendar is (correctly) off
        assert.equal(status0.connected, false);
        // A forged / missing state is refused
        const bad = await fetch(`${API}/api/calendar-sync/callback?code=x&state=forged`, { redirect: 'manual' });
        assert.equal(bad.status, 302);
        assert.match(bad.headers.get('location') || '', /gcal=error/);
        // Connect
        const { url } = (await call('GET', '/api/calendar-sync/connect', me)).body;
        const cb = await fetch(url, { redirect: 'manual' });
        assert.equal(cb.status, 302);
        assert.match(cb.headers.get('location') || '', /\/appointments\?gcal=connected$/);
        const st = (await call('GET', '/api/calendar-sync', me)).body;
        assert.deepEqual([st.connected, st.email], [true, 'calendar@fake.test']);
        const row = await db().user.findFirst({ where: { email: `gcalpush-${run}@smoke.test` }, select: { gcalRefreshTokenEnc: true } });
        assert.ok(row!.gcalRefreshTokenEnc!.startsWith('v1.') && !row!.gcalRefreshTokenEnc!.includes('fake-refresh-token'), 'the refresh token is stored encrypted');
        // Create → an event appears
        const ap = await call('POST', '/api/appointments', me, { title: 'Push showing', type: 'SHOWING', date: new Date(Date.now() + 86400000).toISOString() });
        assert.equal(ap.status, 201);
        assert.ok(await until(async () => !!(await db().appointment.findUnique({ where: { id: ap.body.id } }))?.gcalEventId), 'linked to a Google event');
        const evId = (await db().appointment.findUnique({ where: { id: ap.body.id } }))!.gcalEventId!;
        assert.equal((await events()).find(e => e.id === evId)?.summary, 'Push showing');
        // Change → the event follows
        await call('PATCH', `/api/appointments/${ap.body.id}`, me, { title: 'Push showing (moved)' });
        assert.ok(await until(async () => (await events()).find(e => e.id === evId)?.summary === 'Push showing (moved)'));
        // Cancel → the event is removed
        await call('PATCH', `/api/appointments/${ap.body.id}`, me, { status: 'CANCELLED' });
        assert.ok(await until(async () => !(await events()).some(e => e.id === evId)), 'cancelled appointments leave the calendar');
        // Delete → the event is removed
        const ap2 = await call('POST', '/api/appointments', me, { title: 'Push meeting', date: new Date(Date.now() + 2 * 86400000).toISOString() });
        assert.ok(await until(async () => !!(await db().appointment.findUnique({ where: { id: ap2.body.id } }))?.gcalEventId));
        const ev2 = (await db().appointment.findUnique({ where: { id: ap2.body.id } }))!.gcalEventId!;
        await call('DELETE', `/api/appointments/${ap2.body.id}`, me);
        assert.ok(await until(async () => !(await events()).some(e => e.id === ev2)), 'deleted appointments leave the calendar');
        // Disconnect
        assert.equal((await call('DELETE', '/api/calendar-sync', me)).status, 200);
        assert.equal((await call('GET', '/api/calendar-sync', me)).body.connected, false);
    });

    await step('audit fixes: unproven accounts, email case, client isolation, offer sides, closed deals, uploaded-file references', async () => {
        const g = (body: Record<string, unknown>) => call('POST', '/api/oauth/google', undefined, { idToken: 'dev', ...body });
        // 1. An account whose email was never verified is taken over by the verified owner: the old password and sessions stop working
        const squatter = await register('squat');
        const sEmail = `squat-${run}@smoke.test`;
        await db().user.update({ where: { email: sEmail }, data: { emailVerified: false } });
        const claimed = await g({ email: sEmail, googleId: `g-squat-${run}`, emailVerified: true });
        if (claimed.status !== 503) { // 503: a real GOOGLE_CLIENT_ID is configured, so the dev-mode identity is (correctly) refused
            assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
            assert.equal((await call('GET', '/api/settings/profile', squatter)).status, 401, 'the session opened before the takeover is refused');
            assert.equal((await call('GET', '/api/settings/profile', claimed.body.token)).status, 200, 'the verified owner is signed in');
            const row = await db().user.findUnique({ where: { email: sEmail }, select: { password: true, emailVerified: true } });
            assert.deepEqual([row!.password, row!.emailVerified], [null, true], 'the old password is gone');
        }

        // 2. Email addresses are matched without regard to case or surrounding spaces
        await register('casey');
        const upper = `CASEY-${run}@SMOKE.TEST`;
        assert.equal((await call('POST', '/api/auth/login', undefined, { email: `  ${upper} `, password: 'SmokeTest123!' })).status, 200);
        assert.equal((await db().user.findUnique({ where: { email: upper.toLowerCase() } }))?.email, upper.toLowerCase(), 'addresses are stored in lower case');

        // 3. An agent cannot attach a colleague's client to their own records, and gets no link to it
        const owner = await register('iso');
        const a1 = await joinOrg(owner, 'iso-a1', 'AGENT');
        const a2 = await joinOrg(owner, 'iso-a2', 'AGENT');
        const theirs = await call('POST', '/api/clients', a1.token, { firstName: 'Private', lastName: 'Client', email: `private-${run}@smoke.test` });
        assert.equal(theirs.status, 201, JSON.stringify(theirs.body));
        const dup = await call('POST', '/api/clients', a2.token, { firstName: 'Private', lastName: 'Client', email: `private-${run}@smoke.test` });
        assert.equal(dup.status, 409);
        assert.equal(dup.body.duplicateId, undefined, "no link to a colleague's client");
        const listing = await call('POST', '/api/properties', a2.token, { address: `9 Audit St ${run}`, city: 'New York', state: 'NY', zip: '10001', price: 900000, beds: 2, baths: 1 });
        assert.equal(listing.status, 201, JSON.stringify(listing.body));
        const peeks: [string, Record<string, unknown>][] = [
            ['/api/transactions', { propertyId: listing.body.id, clientId: theirs.body.id, price: 900000 }],
            ['/api/offers', { propertyId: listing.body.id, clientId: theirs.body.id, amount: 880000 }],
            ['/api/appointments', { title: 'Peek', date: new Date(Date.now() + 86400000).toISOString(), clientId: theirs.body.id }],
            ['/api/tasks', { title: 'Peek', linkedClientId: theirs.body.id }],
            ['/api/gifts', { item: 'Peek', clientId: theirs.body.id }],
        ];
        for (const [path, body] of peeks) {
            const r = await call('POST', path, a2.token, body);
            assert.equal(r.status, 400, `${path}: ${JSON.stringify(r.body)}`);
        }

        // 4. Offers: the side that made the offer cannot accept it for the seller, but may accept a counter-offer
        const offer = await call('POST', '/api/offers', a1.token, { propertyId: listing.body.id, clientId: theirs.body.id, amount: 880000 });
        assert.equal(offer.status, 201, JSON.stringify(offer.body));
        assert.equal((await call('PATCH', `/api/offers/${offer.body.id}`, a1.token, { status: 'ACCEPTED' })).status, 403);
        const countered = await call('PATCH', `/api/offers/${offer.body.id}`, a2.token, { status: 'COUNTER', counterAmount: 890000 });
        assert.equal(countered.status, 200, JSON.stringify(countered.body));
        const accepted = await call('PATCH', `/api/offers/${offer.body.id}`, a1.token, { status: 'ACCEPTED' });
        assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
        const deal = accepted.body.transaction;
        assert.ok(deal?.id, 'accepting the counter-offer opened the deal');

        // 5. Closed deals: the agent cannot change the outcome or the money; a manager reopening it withdraws the unpaid commission
        assert.equal((await call('PATCH', `/api/transactions/${deal.id}`, a1.token, { status: 'CLOSED' })).status, 200);
        const commissions = () => db().commission.findMany({ where: { transactionId: deal.id } });
        assert.equal((await commissions()).length, 1);
        assert.equal((await call('PATCH', `/api/transactions/${deal.id}`, a1.token, { commissionRate: 90 })).status, 403);
        assert.equal((await call('PATCH', `/api/transactions/${deal.id}`, a1.token, { status: 'IN_CONTRACT' })).status, 403);
        assert.equal((await call('PATCH', `/api/transactions/${deal.id}`, a1.token, { notes: 'still editable' })).status, 200);
        const reopened = await call('PATCH', `/api/transactions/${deal.id}`, owner, { status: 'FALLEN_THROUGH' });
        assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
        assert.equal((await commissions()).length, 0, 'the unpaid commission is withdrawn');
        assert.equal((await db().property.findUnique({ where: { id: listing.body.id } }))!.status, 'ACTIVE', 'the listing is for sale again');
        assert.equal((await call('PATCH', `/api/transactions/${deal.id}`, owner, { status: 'CLOSED' })).status, 200);
        await db().commission.updateMany({ where: { transactionId: deal.id }, data: { status: 'PAID', paidAt: new Date() } });
        assert.equal((await call('PATCH', `/api/transactions/${deal.id}`, owner, { status: 'IN_CONTRACT' })).status, 400, 'a deal with a paid commission stays closed');

        // 6. A document can only point at a file this brokerage uploaded
        const stray = await call('POST', '/api/documents', a1.token, { name: 'Stray', url: 'https://example.com/x.pdf', storageKey: '00000000-0000-4000-8000-000000000000' });
        assert.equal(stray.status, 400, JSON.stringify(stray.body));

        // 7. A rescheduled appointment gets a new reminder
        const ap = await call('POST', '/api/appointments', a1.token, { title: 'Reminder check', date: new Date(Date.now() + 3 * 86400000).toISOString() });
        await db().appointment.update({ where: { id: ap.body.id }, data: { reminderSent: true } });
        await call('PATCH', `/api/appointments/${ap.body.id}`, a1.token, { date: new Date(Date.now() + 5 * 86400000).toISOString(), force: true });
        assert.equal((await db().appointment.findUnique({ where: { id: ap.body.id } }))!.reminderSent, false);
    });

    await step('billing is per member: each member pays for their own plan; team rules and the 30-day grace period', async () => {
        // Rules (pure functions): who must pay, and when
        const { billingStart, graceEndsAt, mustPay, planRequired, openWhilePlanRequired, isBillableRole } = await import('../src/lib/billing');
        const day = 86400000;
        const start = new Date('2027-01-01T00:00:00Z');
        const at = (d: number) => new Date(start.getTime() + d * day);
        const member = (role: string, tier: string, created: Date) => ({ role, tier, createdAt: created });
        assert.equal(billingStart(at(1), {}), null, 'nothing is enforced without Stripe and a start date');
        assert.equal(billingStart(at(1), { STRIPE_SECRET_KEY: 'x' }), null);
        assert.equal(billingStart(at(-1), { STRIPE_SECRET_KEY: 'x', BILLING_START_DATE: '2027-01-01' }), null, 'not before the start date');
        assert.ok(billingStart(at(1), { STRIPE_SECRET_KEY: 'x', BILLING_START_DATE: '2027-01-01' }));
        const old = member('AGENT', 'CORE', at(-100));
        const fresh = member('AGENT', 'CORE', at(5));
        assert.equal(graceEndsAt(old, start)!.getTime(), at(30).getTime(), 'existing accounts get 30 days');
        assert.equal(graceEndsAt(fresh, start), null, 'accounts created after the start get none');
        assert.equal(mustPay(old, null, at(99)), false, 'billing off: nobody must pay');
        assert.equal(mustPay(old, start, at(29)), false, 'inside the grace period');
        assert.equal(mustPay(old, start, at(31)), true, 'after the grace period');
        assert.equal(mustPay(fresh, start, at(6)), true);
        assert.equal(mustPay(member('AGENT', 'PRO', at(5)), start, at(6)), false, 'a paid member is fine');
        for (const role of ['ATTORNEY', 'LENDER', 'TITLECO', 'SUPERADMIN']) {
            assert.equal(isBillableRole(role), false);
            assert.equal(mustPay(member(role, 'CORE', at(5)), start, at(6)), false, `${role} never pays`);
        }
        for (const role of ['FIRMADMIN', 'MANAGER', 'AGENT', 'MARKETING', 'OFFICE_SUPPORT']) assert.equal(isBillableRole(role), true);
        assert.equal(planRequired(fresh, 1, start, at(6)), false, 'working alone stays free');
        assert.equal(planRequired(fresh, 2, start, at(6)), true, 'a team of two needs paid plans');
        assert.equal(planRequired(old, 2, start, at(10)), false);
        assert.deepEqual(['/api/payments/status', '/api/auth/logout', '/api/settings/profile?x=1', '/api/clients', '/api/settings/org'].map(openWhilePlanRequired), [true, true, true, false, false]);
        // Reminder emails: 14, 7, 3 and 1 days before the grace period ends, then once when a plan is required; each only once
        const { reminderStage } = await import('../src/lib/billing');
        const end = at(30);
        const stageAt = (d: number, last: number | null) => reminderStage(end, last, new Date(end.getTime() - d * day));
        assert.deepEqual([stageAt(20, null), stageAt(14, null), stageAt(10, null), stageAt(7, 14), stageAt(3, 7), stageAt(1, 3), stageAt(0, 1), stageAt(-1, 1)], [null, 14, 14, 7, 3, 1, 0, 0]);
        assert.deepEqual([stageAt(10, 14), stageAt(7, 7), stageAt(0.5, 1), stageAt(-1, 0), stageAt(-5, null)], [null, null, null, null, null], 'never twice, and nothing long after');
        assert.equal(stageAt(2, null), 3, 'a member who qualifies late gets the reminder that fits the time left');

        const hook = (type: string, object: Record<string, unknown>) => call('POST', '/api/payments/webhook', undefined, { type, data: { object } });
        const owner = await register('bill');
        const agent = await joinOrg(owner, 'bill-agent', 'AGENT');
        const attorney = await joinOrg(owner, 'bill-atty', 'ATTORNEY');
        const user = async (label: string) => (await db().user.findUnique({ where: { email: `${label}-${run}@smoke.test` } }))!;
        const ownerId = (await user('bill')).id;

        // Billing is not enforced on this server: nobody is blocked, and status says so
        const status = await call('GET', '/api/payments/status', agent.token);
        assert.equal(status.status, 200, JSON.stringify(status.body));
        assert.deepEqual([status.body.tier, status.body.billable, status.body.planRequired, status.body.graceEndsAt], ['CORE', true, false, null]);
        assert.equal((await call('GET', '/api/payments/status', attorney.token)).body.billable, false);
        // Outside collaborators never buy a plan
        assert.equal((await call('POST', '/api/payments/checkout', attorney.token, { planId: 'PRO_MONTHLY' })).status, 403);

        const probe = await hook('ping', {});
        if (probe.status === 503) return; // Stripe is not configured on this server: nothing more to check
        assert.equal(probe.status, 200, JSON.stringify(probe.body));
        assert.equal((await call('GET', '/api/payments/portal', agent.token)).status, 400, 'nothing to manage before a purchase');

        const sub = (id: string, status: string, price: string) => ({ id, status, customer: `cus_${run}`, metadata: { userId: agent.id }, items: { data: [{ price: { id: price } }] } });

        // The agent's checkout finished: only the agent's plan changes, and it comes from the price being charged
        const done = await hook('checkout.session.completed', { mode: 'subscription', status: 'complete', metadata: { userId: agent.id, planId: 'ELITE_ANNUAL' }, subscription: sub(`sub_a_${run}`, 'active', 'price_smoke_pro_m') });
        assert.equal(done.status, 200, JSON.stringify(done.body));
        let a = await user('bill-agent');
        assert.deepEqual([a.tier, a.stripeCustomerId, a.stripeSubscriptionId], ['PRO', `cus_${run}`, `sub_a_${run}`]);
        assert.equal((await user('bill')).tier, 'CORE', 'a colleague is not upgraded by someone else paying');
        assert.equal((await call('POST', '/api/payments/checkout', agent.token, { planId: 'PRO_MONTHLY' })).status, 409, 'no second subscription');
        assert.equal((await call('GET', '/api/finance/projections', agent.token)).status, 403, 'Pro does not include Elite features');

        // Plan changed in Stripe: the member's own access follows at once
        await hook('customer.subscription.updated', sub(`sub_a_${run}`, 'active', 'price_smoke_elite_a'));
        assert.equal((await user('bill-agent')).tier, 'ELITE');
        assert.equal((await call('GET', '/api/finance/projections', agent.token)).status, 200);
        assert.equal((await call('GET', '/api/finance/projections', owner)).status, 403, 'the colleague on the free plan has no Elite features');
        // A failed charge keeps the plan while Stripe retries; an unknown price changes nothing
        await hook('customer.subscription.updated', sub(`sub_a_${run}`, 'past_due', 'price_smoke_elite_a'));
        await hook('customer.subscription.updated', sub(`sub_a_${run}`, 'active', 'price_unknown'));
        assert.equal((await user('bill-agent')).tier, 'ELITE');

        // Someone else's subscription, an old one ending, or an event naming another member cannot change this member
        await hook('customer.subscription.deleted', { ...sub(`sub_x_${run}`, 'canceled', 'price_smoke_pro_m'), customer: `cus_stranger_${run}`, metadata: {} });
        await hook('customer.subscription.deleted', sub(`sub_old_${run}`, 'canceled', 'price_smoke_pro_m'));
        assert.equal((await user('bill-agent')).tier, 'ELITE', 'only the current subscription ending downgrades');
        await hook('customer.subscription.updated', { ...sub(`sub_a_${run}`, 'active', 'price_smoke_elite_a'), metadata: { userId: ownerId } });
        assert.equal((await user('bill')).tier, 'CORE', 'the other member is untouched');

        // Deactivating a member also asks Stripe to end their plan (not reachable with the placeholder key used here)
        assert.equal((await call('DELETE', `/api/settings/users/${agent.id}`, owner)).status, 200);
        a = await user('bill-agent');
        assert.equal(a.isActive, false);

        // Cancelled in Stripe: back to the free plan
        const solo = await register('bill-solo');
        const soloId = (await user('bill-solo')).id;
        const sub2 = (status: string) => ({ id: `sub_s_${run}`, status, customer: `cus_s_${run}`, metadata: { userId: soloId }, items: { data: [{ price: { id: 'price_smoke_pro_m' } }] } });
        await hook('customer.subscription.created', sub2('active'));
        assert.equal((await user('bill-solo')).tier, 'PRO');
        await hook('customer.subscription.deleted', sub2('canceled'));
        const s = await user('bill-solo');
        assert.deepEqual([s.tier, s.stripeSubscriptionId], ['CORE', null]);
        assert.equal((await call('GET', '/api/payments/status', solo)).body.hasSubscription, false);
    });

    await step('money is calculated in whole cents: sums, percentages and splits never drift', async () => {
        const { toCents, money, sumMoney, percentOf, splitMoney } = await import('../src/lib/money');
        assert.deepEqual([toCents(1.005), toCents(0.1 + 0.2), toCents(19.99), toCents(NaN)], [101, 30, 1999, 0]);
        assert.deepEqual([money(1.005), money(2.675), money(1234.5), money(0.1 + 0.2)], [1.01, 2.68, 1234.5, 0.3]);
        assert.equal(sumMoney([0.1, 0.2]), 0.3, 'plain addition would give 0.30000000000000004');
        assert.equal(sumMoney(Array(1000).fill(0.01)), 10);
        assert.equal(sumMoney([1.1, null, undefined, 2.2]), 3.3);
        assert.deepEqual([percentOf(1250000, 3), percentOf(333333.33, 2.5), percentOf(100.01, 70)], [37500, 8333.33, 70.01]);
        // A split always adds up to the whole: 100.01 at 50/50 is 50.01 + 50.00, never 50.01 + 50.01
        assert.deepEqual(splitMoney(100.01, [50, 50]), [50.01, 50]);
        assert.deepEqual(splitMoney(100, [60, 40]), [60, 40]);
        assert.deepEqual(splitMoney(0.05, [33, 33, 34]), [0.02, 0.01, 0.02]);
        for (const [amount, shares] of [[8333.33, [60, 40]], [37500.01, [33.3, 66.7]], [1, [1, 1, 1]], [99999.99, [50, 50]]] as [number, number[]][]) {
            assert.equal(sumMoney(splitMoney(amount, shares)), amount, `split of ${amount} adds up`);
        }
        assert.deepEqual(splitMoney(10, [0, 0]), [0, 0]);

        // A price typed with more than two decimals is stored to the cent
        const owner = await register('money');
        const prop = await call('POST', '/api/properties', owner, { address: '1 Cent St', city: 'New York', state: 'NY', zip: '10001', price: 500000, beds: 1, baths: 1 });
        assert.equal(prop.status, 201, JSON.stringify(prop.body));
        const cli = await call('POST', '/api/clients', owner, { firstName: 'Penny', lastName: 'Wise', email: `penny-${run}@example.com` });
        assert.equal(cli.status, 201, JSON.stringify(cli.body));
        const deal = await call('POST', '/api/transactions', owner, { propertyId: prop.body.id, clientId: cli.body.id, price: 500000.129 });
        assert.equal(deal.status, 201, JSON.stringify(deal.body));
        assert.equal(deal.body.price, 500000.13);
    });

    await step('trial-ending reminders: 3 days and 1 day before the end, each once, never after', async () => {
        const { trialReminderStage, trialEndMatters } = await import('../src/lib/billing');
        const day = 24 * 60 * 60 * 1000;
        const end = new Date('2027-01-15T00:00:00Z');
        const at = (daysLeft: number, last: number | null) => trialReminderStage(end, last, new Date(end.getTime() - daysLeft * day));
        assert.deepEqual([at(10, null), at(3.5, null), at(3, null), at(2, null), at(1, 3), at(0.2, 3)], [null, null, 3, 3, 1, 1]);
        assert.deepEqual([at(2, 3), at(1, 1), at(0.5, 1), at(0, 3), at(-1, null)], [null, null, null, null, null], 'never twice, and nothing once the trial is over');
        assert.equal(at(0.5, null), 1, 'a late start only gets the reminder that fits the time left');
        // Only brokerages where somebody would lose Elite are reminded
        const member = (selfTier: string, companyTier: string | null = null, role = 'AGENT', isActive = true) => ({ selfTier, companyTier, role, isActive });
        const pays = (companyPlan: string | null, subscriptionStatus = 'active') => ({ companyPlan, stripeSubscriptionId: companyPlan ? 'sub_x' : null, subscriptionStatus });
        assert.deepEqual([
            trialEndMatters([member('CORE')], pays(null)),
            trialEndMatters([member('CORE')], pays('PRO')),              // Elite on trial, Pro afterwards
            trialEndMatters([member('CORE')], pays('ELITE', 'canceled')),
            trialEndMatters([member('CORE', 'PRO')], pays('ELITE')),
            trialEndMatters([member('CORE')], pays('ELITE')),
            trialEndMatters([member('ELITE'), member('CORE', null, 'ATTORNEY'), member('CORE', null, 'AGENT', false)], pays(null)),
        ], [true, true, true, true, false, false]);
        // The text exists in every language and names the brokerage and the date
        for (const lang of LANGS) {
            const t = EMAIL[lang].trial;
            assert.ok(t.subject(1) && t.subject(3) && t.subject(1) !== t.subject(3) && t.title && t.how && t.button, `trial email text in ${lang}`);
            const body = t.body('Ann', 'Acme Realty', '2027-01-15', 3);
            assert.ok(body.includes('Ann') && body.includes('Acme Realty') && body.includes('2027-01-15'), `trial email body in ${lang}`);
        }
    });

    await step('free Elite trial: a new brokerage and the members it invites get Elite for 14 days, then return to their plan', async () => {
        const { trialDays, newTrialEnd, onTrial } = await import('../src/lib/billing');
        const day = 86400000;
        const now = new Date('2027-03-01T00:00:00Z');
        assert.deepEqual([trialDays({}), trialDays({ TRIAL_DAYS: '' }), trialDays({ TRIAL_DAYS: '7' }), trialDays({ TRIAL_DAYS: '0' }), trialDays({ TRIAL_DAYS: 'x' }), trialDays({ TRIAL_DAYS: '365' })], [14, 14, 7, 0, 0, 90]);
        assert.equal(newTrialEnd(now, {})!.getTime(), now.getTime() + 14 * day);
        assert.equal(newTrialEnd(now, { TRIAL_DAYS: '0' }), null, 'TRIAL_DAYS=0 turns the trial off');
        const org = { trialEndsAt: new Date(now.getTime() + day) };
        assert.equal(onTrial({ role: 'AGENT', isActive: true }, org, now), true);
        assert.equal(onTrial({ role: 'ATTORNEY', isActive: true }, org, now), false, 'outside collaborators are not part of the trial');
        assert.equal(onTrial({ role: 'AGENT', isActive: false }, org, now), false);
        assert.equal(onTrial({ role: 'AGENT', isActive: true }, org, new Date(now.getTime() + 2 * day)), false, 'over once the end has passed');
        assert.equal(onTrial({ role: 'AGENT', isActive: true }, { trialEndsAt: null }, now), false);

        if (!process.env.DATABASE_URL) { console.log('    (skipped the end-to-end part: set DATABASE_URL)'); return; }
        const reg = await call('POST', '/api/auth/register', undefined, { name: 'Trial Owner', email: `trial-${run}@smoke.test`, password: 'SmokeTest123!', orgName: `Trial Realty ${run}` });
        assert.equal(reg.status, 201, JSON.stringify(reg.body));
        if (reg.body.user.tier !== 'ELITE') { console.log('    (skipped: the trial is turned off on this server, TRIAL_DAYS=0)'); return; }
        const owner = reg.body.token as string;
        const status = await call('GET', '/api/payments/status', owner);
        assert.equal(status.status, 200, JSON.stringify(status.body));
        assert.deepEqual([status.body.tier, status.body.paidTier], ['ELITE', 'CORE'], 'Elite on trial, while nothing is paid');
        const left = new Date(status.body.trialEndsAt).getTime() - Date.now();
        assert.ok(left > 13.9 * day && left <= 14 * day, `the trial lasts 14 days (${left})`);
        assert.equal((await call('GET', '/api/finance/projections', owner)).status, 200, 'Elite features are open during the trial');

        // A member invited during the trial gets Elite too; an outside collaborator stays free
        const agent = await joinOrg(owner, 'trial-agent', 'AGENT');
        const atty = await joinOrg(owner, 'trial-atty', 'ATTORNEY');
        const tierOf = async (label: string) => (await db().user.findUnique({ where: { email: `${label}-${run}@smoke.test` } }))!.tier;
        assert.equal(await tierOf('trial-agent'), 'ELITE');
        assert.equal(await tierOf('trial-atty'), 'CORE');
        assert.equal((await call('GET', '/api/finance/projections', agent.token)).status, 200);

        // Another brokerage is not affected
        const other = await register('trial-other');
        assert.equal((await call('GET', '/api/finance/projections', other)).status, 403);

        // The trial ends: the next recalculation returns everyone to the plan they pay for
        await db().organization.update({ where: { id: reg.body.user.orgId }, data: { trialEndsAt: new Date(Date.now() - 60 * 1000) } });
        assert.equal((await call('DELETE', `/api/settings/users/${atty.id}`, owner)).status, 200); // any team change recalculates plans
        assert.equal(await tierOf('trial'), 'CORE');
        assert.equal(await tierOf('trial-agent'), 'CORE');
        assert.equal((await call('GET', '/api/finance/projections', owner)).status, 403, 'Elite features close after the trial');
        const after = await call('GET', '/api/payments/status', owner);
        assert.deepEqual([after.body.tier, after.body.trialEndsAt], ['CORE', null]);
    });

    await step('billing: a brokerage can pay for its members, with a level per member and seats that follow the team', async () => {
        const hook = (type: string, object: Record<string, unknown>) => call('POST', '/api/payments/webhook', undefined, { type, data: { object } });
        const owner = await register('co');
        const a1 = await joinOrg(owner, 'co-a1', 'AGENT');
        const a2 = await joinOrg(owner, 'co-a2', 'AGENT');
        const atty = await joinOrg(owner, 'co-atty', 'ATTORNEY');
        const stranger = await register('co-stranger');
        const user = async (label: string) => (await db().user.findUnique({ where: { email: `${label}-${run}@smoke.test` } }))!;
        const org = async () => (await db().organization.findUnique({ where: { id: (await user('co')).orgId } }))!;
        const tiers = async (...labels: string[]) => Promise.all(labels.map(async l => (await user(l)).tier));

        // Only an admin sees or changes what the brokerage pays for
        assert.equal((await call('GET', '/api/payments/company', a1.token)).status, 403);
        assert.equal((await call('POST', '/api/payments/company/checkout', a1.token, { plan: 'PRO', cycle: 'MONTHLY' })).status, 403);
        const before = await call('GET', '/api/payments/company', owner);
        assert.deepEqual([before.body.discount?.percent, before.body.discount?.next?.from], [0, 5], 'a small team gets no volume discount yet');
        assert.equal(before.status, 200, JSON.stringify(before.body));
        assert.deepEqual([before.body.active, before.body.members.length], [false, 3], 'three internal members; the attorney is not a paid seat');

        const probe = await hook('ping', {});
        if (probe.status === 503) return; // Stripe is not configured on this server: nothing more to check

        // The brokerage's checkout finished: every internal member gets the chosen level, outside roles are untouched
        const sub = (status: string) => ({ id: `sub_co_${run}`, status, customer: `cus_co_${run}`, metadata: {}, items: { data: [] } });
        const orgId = (await org()).id;
        const done = await hook('checkout.session.completed', { mode: 'subscription', status: 'complete', metadata: { orgId, companyPlan: 'PRO', companyCycle: 'MONTHLY' }, subscription: { ...sub('active'), metadata: { orgId } } });
        assert.equal(done.status, 200, JSON.stringify(done.body));
        let o = await org();
        assert.deepEqual([o.companyPlan, o.companyCycle, o.stripeSubscriptionId, o.subscriptionStatus], ['PRO', 'MONTHLY', `sub_co_${run}`, 'active']);
        assert.deepEqual(await tiers('co', 'co-a1', 'co-a2', 'co-atty'), ['PRO', 'PRO', 'PRO', 'CORE']);
        assert.equal((await user('co-stranger')).tier, 'CORE', 'another brokerage is untouched');
        assert.equal((await call('GET', '/api/payments/status', a1.token)).body.paidByCompany, true);
        assert.equal((await call('GET', '/api/payments/status', atty.token)).body.paidByCompany, false);
        // A covered member cannot also buy a plan (that would charge twice); the brokerage cannot check out twice
        assert.equal((await call('POST', '/api/payments/checkout', a2.token, { planId: 'PRO_MONTHLY' })).status, 409);
        assert.equal((await call('POST', '/api/payments/company/checkout', owner, { plan: 'PRO', cycle: 'MONTHLY' })).status, 409);

        // The admin gives one member Elite: only that member's plan changes
        assert.equal((await call('PATCH', `/api/payments/company/members/${a2.id}`, a1.token, { level: 'ELITE' })).status, 403);
        assert.equal((await call('PATCH', `/api/payments/company/members/${a2.id}`, stranger, { level: 'ELITE' })).status, 404, 'not a member of that brokerage');
        assert.equal((await call('PATCH', `/api/payments/company/members/${atty.id}`, owner, { level: 'ELITE' })).status, 404, 'outside roles have no seat');
        const lvl = await call('PATCH', `/api/payments/company/members/${a2.id}`, owner, { level: 'ELITE' });
        assert.deepEqual([lvl.status, lvl.body.tier], [200, 'ELITE'], JSON.stringify(lvl.body));
        assert.deepEqual(await tiers('co', 'co-a1', 'co-a2'), ['PRO', 'PRO', 'ELITE']);
        assert.equal((await call('GET', '/api/finance/projections', a2.token)).status, 200);
        assert.equal((await call('GET', '/api/finance/projections', a1.token)).status, 403);

        // A new member gets a seat and the brokerage's default level as soon as they join
        const a3 = await joinOrg(owner, 'co-a3', 'AGENT');
        assert.equal((await user('co-a3')).tier, 'PRO');
        let seats = (await call('GET', '/api/payments/company', owner)).body;
        assert.deepEqual([seats.active, seats.plan, seats.seats], [true, 'PRO', { PRO: 3, ELITE: 1 }]);
        // Deactivating a member frees their seat
        assert.equal((await call('DELETE', `/api/settings/users/${a2.id}`, owner)).status, 200);
        seats = (await call('GET', '/api/payments/company', owner)).body;
        assert.deepEqual(seats.seats, { PRO: 3, ELITE: 0 });
        assert.equal((await user('co-a2')).tier, 'CORE');

        // A member who also pays for themselves keeps the higher of the two plans
        await hook('customer.subscription.created', { id: `sub_own_${run}`, status: 'active', customer: `cus_own_${run}`, metadata: { userId: a3.id }, items: { data: [{ price: { id: 'price_smoke_elite_a' } }] } });
        assert.equal((await user('co-a3')).tier, 'ELITE');

        // A failed charge keeps the seats while Stripe retries; when the brokerage's subscription ends, members
        // fall back to what they pay for themselves
        await hook('customer.subscription.updated', { ...sub('past_due'), metadata: { orgId } });
        assert.deepEqual(await tiers('co', 'co-a1'), ['PRO', 'PRO']);
        await hook('customer.subscription.deleted', { ...sub('canceled'), metadata: { orgId } });
        o = await org();
        assert.deepEqual([o.companyPlan, o.stripeSubscriptionId], [null, null]);
        assert.deepEqual(await tiers('co', 'co-a1', 'co-a3'), ['CORE', 'CORE', 'ELITE']);
        assert.equal((await call('GET', '/api/payments/company', owner)).body.active, false);

        // Daily reconciliation: what must change on the Stripe subscription so it charges for today's seats
        const { seatChanges, nextReconcileAt, volumeDiscount, volumeInfo, discountChange } = await import('../src/lib/billing');
        // Volume discount for brokerage-paid seats: 10% from 5, 15% from 25, negotiated from 50 (Pro and Elite together)
        assert.deepEqual([1, 4, 5, 24, 25, 49, 50, 200].map(volumeDiscount), [0, 0, 10, 10, 15, 15, 15, 15]);
        assert.deepEqual(volumeInfo(3), { seats: 3, percent: 0, next: { from: 5, percent: 10 }, negotiated: false });
        assert.deepEqual(volumeInfo(30), { seats: 30, percent: 15, next: null, negotiated: false });
        assert.equal(volumeInfo(50).negotiated, true);
        assert.deepEqual(discountChange([], 10), { coupon: 'crm-volume-10' }, 'a team reaching 5 seats gets the coupon');
        assert.equal(discountChange(['crm-volume-10'], 10), null, 'already right: Stripe is not touched');
        assert.deepEqual(discountChange(['crm-volume-10'], 15), { coupon: 'crm-volume-15' }, 'moving up a tier swaps the coupon');
        assert.equal(discountChange(['crm-volume-10'], 0), 'clear', 'below 5 seats our coupon is removed');
        assert.equal(discountChange([], 0), null);
        assert.equal(discountChange(['negotiated-20'], 10), null, 'a negotiated coupon is never touched');
        assert.equal(discountChange([null], 0), null, 'an unreadable discount is left alone');
        const prices = { PRO: 'price_p', ELITE: 'price_e' };
        const line = (id: string, price: string, quantity: number) => ({ id, price, quantity });
        assert.deepEqual(seatChanges([line('si_p', 'price_p', 3), line('si_e', 'price_e', 1)], { PRO: 3, ELITE: 1 }, prices), [], 'already right: Stripe is not touched');
        assert.deepEqual(seatChanges([line('si_p', 'price_p', 1)], { PRO: 2, ELITE: 1 }, prices), [{ id: 'si_p', quantity: 2 }, { price: 'price_e', quantity: 1 }], 'a missed seat and a missing level are added');
        assert.deepEqual(seatChanges([line('si_p', 'price_p', 3), line('si_e', 'price_e', 2)], { PRO: 4, ELITE: 0 }, prices), [{ id: 'si_p', quantity: 4 }, { id: 'si_e', deleted: true }], 'a level nobody is on is removed');
        assert.deepEqual(seatChanges([line('si_x', 'price_other', 9)], { PRO: 1, ELITE: 0 }, prices), [{ price: 'price_p', quantity: 1 }], 'lines for other prices are left alone');
        assert.deepEqual(seatChanges([], { PRO: 2, ELITE: 0 }, { PRO: undefined, ELITE: 'price_e' }), [], 'a level without a configured price is skipped');
        const hour = 60 * 60 * 1000;
        assert.deepEqual([nextReconcileAt(0, 0), nextReconcileAt(0, 2)], [24 * hour, hour], 'daily; an hour later after a failure');
    });

    await step('security policy is saved and enforced', async () => {
        if (!process.env.DATABASE_URL || !process.env.JWT_SECRET) {
            console.log('    (skipped: set DATABASE_URL and JWT_SECRET to run the security policy checks)');
            return;
        }
        const prisma = new PrismaClient();
        try {
            const owner = await register('secpol');
            const me = await call('GET', '/api/settings/profile', owner);
            const ownerId = me.body.id as string;
            const patch = (token: string, body: unknown) => call('PATCH', '/api/settings/security', token, body);

            // Defaults match the behaviour before the policy existed
            const def = await call('GET', '/api/settings/security', owner);
            assert.equal(def.status, 200);
            assert.deepEqual({ ...def.body, yourIp: undefined }, { yourIp: undefined, ipAllowlist: [], ipAllowlistDisabled: false,  sessionTimeoutMinutes: 1440, minPasswordLength: 8, requirePasswordSpecialChar: false, passwordExpiryDays: 0, logoutOnPasswordChange: true });

            // Validation and permission
            assert.equal((await patch(owner, { sessionTimeoutMinutes: 7 })).status, 400);
            assert.equal((await patch(owner, { minPasswordLength: 4 })).status, 400);
            assert.equal((await patch(owner, { passwordExpiryDays: 5 })).status, 400);
            assert.equal((await patch(owner, { requirePasswordSpecialChar: 'yes' })).status, 400);
            assert.equal((await patch(owner, {})).status, 400);
            // One invitation can be retried: a rejected password does not consume it (pending invites reserve seats)
            const inviteMember = async (label: string, attempts: Array<[string, number]>) => {
                const email = `${label}-${run}@smoke.test`;
                const inv = await call('POST', '/api/settings/invite', owner, { email, role: 'AGENT' });
                assert.equal(inv.status, 200, JSON.stringify(inv.body));
                const row = await prisma.invitation.findFirst({ where: { email }, orderBy: { createdAt: 'desc' } });
                let token: string | undefined;
                for (const [password, wantStatus] of attempts) {
                    const acc = await call('POST', '/api/auth/accept-invite', undefined, { name: label, email, password, inviteToken: row!.token });
                    assert.equal(acc.status, wantStatus, `${label} with "${password}": ${JSON.stringify(acc.body)}`);
                    if (acc.status === 201) token = acc.body.token as string;
                }
                return token;
            };
            const agentToken = (await inviteMember('secagent', [['SmokeTest123!', 201]]))!;
            assert.equal((await patch(agentToken, { minPasswordLength: 20 })).status, 403, 'agents cannot change the policy');

            // Password rules apply to invitations
            assert.equal((await patch(owner, { minPasswordLength: 12, requirePasswordSpecialChar: true })).status, 200);
            await inviteMember('secnew', [['Ab1!short', 400], ['NoSpecialChars123', 400], ['Long-Enough-Pass1', 201]]);
            assert.equal((await patch(owner, { minPasswordLength: 8, requirePasswordSpecialChar: false })).status, 200);

            // Session length: a token older than the limit is refused with 401 (not 403)
            const now = Math.floor(Date.now() / 1000);
            const oldToken = jwt.sign({ userId: ownerId, iat: now - 20 * 60 }, process.env.JWT_SECRET!, { algorithm: 'HS256', expiresIn: '24h' });
            assert.equal((await call('GET', '/api/settings/profile', oldToken)).status, 200, 'a 20-minute-old session is fine with the default limit');
            assert.equal((await patch(owner, { sessionTimeoutMinutes: 15 })).status, 200);
            const expired = await call('GET', '/api/settings/profile', oldToken);
            assert.equal(expired.status, 401);
            assert.equal(expired.body.code, 'SESSION_EXPIRED');
            assert.equal((await call('GET', '/api/settings/profile', owner)).status, 200, 'a fresh session still works');
            assert.equal((await patch(owner, { sessionTimeoutMinutes: 1440 })).status, 200);

            // Signing out on password change: sessions started before the change stop working
            await prisma.user.update({ where: { id: ownerId }, data: { passwordChangedAt: new Date() } });
            // The owner's own earlier session is now stale too, so continue with a session that starts after the change
            const fresh = jwt.sign({ userId: ownerId }, process.env.JWT_SECRET!, { algorithm: 'HS256', expiresIn: '24h' });
            assert.equal((await patch(fresh, { logoutOnPasswordChange: true })).status, 200); // also flushes the account cache
            const changed = await call('GET', '/api/settings/profile', oldToken);
            assert.equal(changed.status, 401);
            assert.equal(changed.body.code, 'PASSWORD_CHANGED');
            assert.equal((await patch(fresh, { logoutOnPasswordChange: false })).status, 200);
            assert.equal((await call('GET', '/api/settings/profile', oldToken)).status, 200, 'with the switch off, old sessions keep working');
            assert.equal((await patch(fresh, { logoutOnPasswordChange: true })).status, 200);

            // Password expiry: enforced at sign-in when the server can send reset emails, otherwise ignored so nobody is locked out
            assert.equal((await patch(fresh, { passwordExpiryDays: 30 })).status, 200);
            await prisma.user.update({ where: { id: ownerId }, data: { passwordChangedAt: new Date(Date.now() - 40 * 86400000) } });
            const login = await call('POST', '/api/auth/login', undefined, { email: `secpol-${run}@smoke.test`, password: 'SmokeTest123!' });
            if (process.env.EMAIL_API_KEY && process.env.EMAIL_FROM) {
                assert.equal(login.status, 403, JSON.stringify(login.body));
                assert.equal(login.body.code, 'PASSWORD_EXPIRED');
            } else {
                assert.equal(login.status, 200, 'without a working reset email the expiry must not lock anyone out');
            }
        } finally {
            await prisma.$disconnect();
        }
    });

    // Permission matrix: 401 vs 403 stay distinct, and each role only reaches what it should.
    // Needs DATABASE_URL (the invitation token is only ever emailed, so we read it from the DB).
    await step('permission matrix: roles, tiers and 401 / 403 behaviour', async () => {
        if (!process.env.DATABASE_URL) {
            console.log('    (skipped: set DATABASE_URL to run the permission matrix)');
            return;
        }
        const prisma = new PrismaClient();
        try {
            const owner = await register('perm');
            const join = async (label: string, role: string) => {
                const email = `${label}-${run}@smoke.test`;
                const inv = await call('POST', '/api/settings/invite', owner, { email, role });
                assert.equal(inv.status, 200, JSON.stringify(inv.body));
                const row = await prisma.invitation.findFirst({ where: { email }, orderBy: { createdAt: 'desc' } });
                assert.ok(row, 'invitation row exists');
                const acc = await call('POST', '/api/auth/accept-invite', undefined, { name: `${label} User`, email, password: 'SmokeTest123!', inviteToken: row!.token });
                assert.equal(acc.status, 201, JSON.stringify(acc.body));
                return { token: acc.body.token as string, id: acc.body.user?.id as string };
            };
            const manager = await join('permmgr', 'MANAGER');
            const agent = await join('permagent', 'AGENT');
            const me = await call('GET', '/api/settings/profile', owner);
            const ownerId = me.body.id as string;
            assert.ok(ownerId && manager.id && agent.id, 'user ids resolved');

            const expectStatus = async (who: string, token: string | undefined, method: string, path: string, want: number, body?: unknown) => {
                const r = await call(method, path, token, body);
                assert.equal(r.status, want, `${who} ${method} ${path}: expected ${want}, got ${r.status} ${JSON.stringify(r.body)?.slice(0, 120)}`);
            };

            // Not signed in, or a bad token: always 401, never 403
            for (const path of ['/api/clients', '/api/settings/users', '/api/finance/payout-requests', '/api/dashboard']) {
                await expectStatus('anonymous', undefined, 'GET', path, 401);
                await expectStatus('bad token', 'not-a-real-token', 'GET', path, 401);
            }

            // Agent: no management or admin endpoints
            await expectStatus('agent', agent.token, 'GET', '/api/settings/users', 403);
            await expectStatus('agent', agent.token, 'POST', '/api/settings/invite', 403, { email: `nope-${run}@smoke.test`, role: 'AGENT' });
            await expectStatus('agent', agent.token, 'PATCH', '/api/settings/organization', 403, { name: 'Hijacked' });
            await expectStatus('agent', agent.token, 'GET', '/api/settings/organization/audit-log', 403);
            await expectStatus('agent', agent.token, 'GET', '/api/settings/organization/export', 403);
            await expectStatus('agent', agent.token, 'PUT', `/api/settings/users/${manager.id}/role`, 403, { role: 'FIRMADMIN' });
            await expectStatus('agent', agent.token, 'DELETE', `/api/settings/users/${manager.id}`, 403);
            await expectStatus('agent', agent.token, 'GET', '/api/settings/lead-routing', 403);
            await expectStatus('agent', agent.token, 'PUT', '/api/settings/checklist-template', 403, { items: null });
            await expectStatus('agent', agent.token, 'GET', '/api/finance/payout-requests', 403);
            await expectStatus('agent', agent.token, 'POST', '/api/finance/commissions/none/approve', 403);

            // Manager: management endpoints yes, admin-only endpoints no
            await expectStatus('manager', manager.token, 'GET', '/api/settings/users', 200);
            await expectStatus('manager', manager.token, 'GET', '/api/settings/lead-routing', 200);
            await expectStatus('manager', manager.token, 'GET', '/api/finance/payout-requests', 200);
            await expectStatus('manager', manager.token, 'PATCH', '/api/settings/organization', 403, { name: 'Hijacked' });
            await expectStatus('manager', manager.token, 'GET', '/api/settings/organization/audit-log', 403);
            await expectStatus('manager', manager.token, 'GET', '/api/settings/organization/export', 403);
            await expectStatus('manager', manager.token, 'PUT', `/api/settings/users/${agent.id}/role`, 403, { role: 'MANAGER' });
            await expectStatus('manager', manager.token, 'DELETE', `/api/settings/users/${agent.id}`, 403);
            await expectStatus('manager', manager.token, 'POST', '/api/settings/invite', 403, { email: `admin-${run}@smoke.test`, role: 'FIRMADMIN' });

            // Firm admin (the owner): everything above is allowed
            await expectStatus('owner', owner, 'GET', '/api/settings/users', 200);
            await expectStatus('owner', owner, 'GET', '/api/settings/organization/audit-log', 200);
            await expectStatus('owner', owner, 'GET', '/api/settings/organization/export', 200);

            // Subscription tier: a CORE org is refused ELITE features with 403 (not 401) and the required tier
            const tier = await call('GET', '/api/finance/projections', owner);
            assert.equal(tier.status, 403, JSON.stringify(tier.body));
            assert.equal(tier.body.requiredTier, 'ELITE');

            // Row level: an agent cannot see or take over another user's client, a manager can reassign
            const c = await call('POST', '/api/clients', owner, { firstName: 'Perm', lastName: `Client${run}`, email: `permclient-${run}@example.com` });
            assert.equal(c.status, 201, JSON.stringify(c.body));
            const cid = c.body.id as string;
            const peek = await call('GET', `/api/clients/${cid}`, agent.token);
            assert.ok(peek.status === 403 || peek.status === 404, `agent must not read the owner's client, got ${peek.status}`);
            const list = await call('GET', `/api/clients?q=Client${run}`, agent.token);
            assert.equal(list.status, 200);
            assert.equal(list.body.total, 0, "agent list must not include the owner's client");
            await expectStatus('agent', agent.token, 'PATCH', `/api/clients/${cid}`, 404, { notes: 'x' });
            await expectStatus('agent', agent.token, 'POST', '/api/clients', 403, { firstName: 'Steal', lastName: 'Lead', agentId: ownerId });
            await expectStatus('manager', manager.token, 'PATCH', `/api/clients/${cid}`, 200, { agentId: agent.id });
            await expectStatus('agent', agent.token, 'GET', `/api/clients/${cid}`, 200);
        } finally {
            await prisma.$disconnect();
        }
    });

    // ── Settings policies and preferences (Settings > CRM / Properties / Finance / Appointments / Documents) ──
    // These steps create staff accounts, so they need DATABASE_URL (to read invitation tokens).
    const needsDb = (name: string) => {
        if (process.env.DATABASE_URL) return false;
        console.log(`    (skipped ${name}: set DATABASE_URL)`);
        return true;
    };

    await step('settings policies and preferences: defaults, validation, permissions, audit trail', async () => {
        if (needsDb('policies')) return;
        const owner = await register('pol');
        const agent = await joinOrg(owner, 'polagent', 'AGENT');

        const def = await call('GET', '/api/settings/policies', agent.token);
        assert.equal(def.status, 200, JSON.stringify(def.body));
        const d = def.body.policies;
        assert.equal(d.crm.maxClientsPerAgent, 0, 'no client limit by default');
        assert.equal(d.crm.clientVisibility, 'own');
        assert.equal(d.crm.duplicateCheck, true);
        assert.equal(d.properties.photosRequiredToActivate, 0);
        assert.equal(d.finance.fiscalYearStartMonth, 1);
        assert.equal(d.appointments.preventDoubleBooking, false);
        assert.equal(d.documents.maxFileSizeMb, 20);
        assert.ok(d.crm.leadSources.includes('Referral'));

        assert.equal((await call('GET', '/api/settings/policies')).status, 401, 'anonymous cannot read policies');
        assert.equal((await call('PATCH', '/api/settings/policies', agent.token, { crm: { maxClientsPerAgent: 5 } })).status, 403, 'agents cannot change policies');

        for (const bad of [
            { crm: { clientVisibility: 'team' } }, { crm: { maxClientsPerAgent: -1 } }, { crm: { requiredFields: ['ssn'] } },
            { crm: { leadSources: [] } }, { crm: { unknownOption: 1 } }, { unknownSection: {} },
            { finance: { fiscalYearStartMonth: 13 } }, { documents: { maxFileSizeMb: 21 } }, { documents: { allowedFormats: [] } },
            { appointments: { workdayStart: '18:00', workdayEnd: '09:00' } }, { appointments: { bufferMinutes: 7 } },
            { properties: { photosRequiredToActivate: 5, maxPhotosPerListing: 3 } },
        ]) {
            const r = await call('PATCH', '/api/settings/policies', owner, bad);
            assert.equal(r.status, 400, `should reject ${JSON.stringify(bad)}: ${JSON.stringify(r.body)}`);
        }
        const unchanged = await call('GET', '/api/settings/policies', owner);
        assert.deepEqual(unchanged.body.policies, d, 'rejected changes leave the policies untouched');

        const ok = await call('PATCH', '/api/settings/policies', owner, { crm: { maxClientsPerAgent: 7, requiredFields: ['phone', 'phone'] }, finance: { fiscalYearStartMonth: 4 } });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.deepEqual(ok.body.policies.crm.requiredFields, ['phone'], 'duplicates are removed');
        const seen = await call('GET', '/api/settings/policies', agent.token);
        assert.equal(seen.body.policies.crm.maxClientsPerAgent, 7, 'members see the new policy right away');
        assert.equal(seen.body.policies.finance.fiscalYearStartMonth, 4);

        // An identical save changes nothing and adds no audit entry
        await call('PATCH', '/api/settings/policies', owner, { crm: { maxClientsPerAgent: 7 } });
        const log = await call('GET', '/api/settings/organization/audit-log', owner);
        const entries = log.body.logs.filter((l: any) => l.action === 'UPDATE_ORG_POLICIES');
        assert.equal(entries.length, 1, 'only the real change is audited');
        assert.equal(JSON.parse(entries[0].after)['crm.maxClientsPerAgent'], 7);
        assert.equal(JSON.parse(entries[0].before)['crm.maxClientsPerAgent'], 0);

        // Personal preferences: own values only, validated
        const p0 = await call('GET', '/api/settings/preferences', agent.token);
        assert.equal(p0.status, 200);
        assert.equal(p0.body.preferences.appointments.reminderLeadHours, 24);
        assert.equal(p0.body.preferences.crm.showBudget, true);
        assert.equal((await call('PATCH', '/api/settings/preferences', agent.token, { appointments: { reminderLeadHours: 3 } })).status, 400);
        assert.equal((await call('PATCH', '/api/settings/preferences', agent.token, { nope: {} })).status, 400);
        const p1 = await call('PATCH', '/api/settings/preferences', agent.token, { appointments: { reminderLeadHours: 2, defaultDurationMin: 45 }, crm: { compactList: true } });
        assert.equal(p1.status, 200, JSON.stringify(p1.body));
        assert.equal((await call('GET', '/api/settings/preferences', agent.token)).body.preferences.appointments.reminderLeadHours, 2);
        assert.equal((await call('GET', '/api/settings/preferences', owner)).body.preferences.appointments.reminderLeadHours, 24, "one person's preferences never change another's");
        assert.equal((await call('GET', '/api/settings/preferences')).status, 401);
    });

    await step('CRM policy is enforced: required fields, client limit, duplicate check, visibility, import', async () => {
        if (needsDb('CRM policy')) return;
        const owner = await register('crmpol');
        const agent = await joinOrg(owner, 'crmagent', 'AGENT');
        const setPolicy = async (body: unknown) => {
            const r = await call('PATCH', '/api/settings/policies', owner, body);
            assert.equal(r.status, 200, JSON.stringify(r.body));
        };
        let n = 0;
        const person = (extra: Record<string, unknown> = {}) => ({ firstName: 'Pol', lastName: `C${run}`, phone: `555-01${String(++n).padStart(2, '0')}`, email: `pol-${run}-${n}@example.com`, ...extra });

        // Required fields
        await setPolicy({ crm: { requiredFields: ['phone', 'email'], duplicateCheck: false } });
        const noPhone = await call('POST', '/api/clients', owner, { firstName: 'No', lastName: 'Phone', email: `np-${run}@example.com` });
        assert.equal(noPhone.status, 400); assert.equal(noPhone.body.code, 'REQUIRED_FIELD'); assert.match(noPhone.body.error, /Phone/);
        const noEmail = await call('POST', '/api/clients', owner, { firstName: 'No', lastName: 'Email', phone: '555-0000' });
        assert.equal(noEmail.status, 400); assert.match(noEmail.body.error, /Email/);

        // Duplicate check off: the same email / phone can be saved twice
        const a = await call('POST', '/api/clients', owner, person());
        assert.equal(a.status, 201, JSON.stringify(a.body));
        const b = await call('POST', '/api/clients', owner, { ...person(), phone: a.body.phone, email: a.body.email });
        assert.equal(b.status, 201, 'duplicate check is off');
        await setPolicy({ crm: { duplicateCheck: true } });
        assert.equal((await call('POST', '/api/clients', owner, { ...person(), email: a.body.email })).status, 409, 'duplicate check is on again');

        // Required fields also apply when editing
        const clear = await call('PATCH', `/api/clients/${b.body.id}`, owner, { phone: '' });
        assert.equal(clear.status, 400); assert.equal(clear.body.code, 'REQUIRED_FIELD');
        assert.equal((await call('PATCH', `/api/clients/${b.body.id}`, owner, { notes: 'edited' })).status, 200, 'editing other fields is fine');

        // Client limit per agent: counts open clients only
        await setPolicy({ crm: { maxClientsPerAgent: 2 } });
        const over = await call('POST', '/api/clients', owner, person());
        assert.equal(over.status, 409); assert.equal(over.body.code, 'CLIENT_LIMIT');
        assert.equal((await call('DELETE', `/api/clients/${a.body.id}`, owner)).status, 200, 'archiving frees a place');
        const d = await call('POST', '/api/clients', owner, person());
        assert.equal(d.status, 201, JSON.stringify(d.body));
        const reopen = await call('PATCH', `/api/clients/${a.body.id}`, owner, { status: 'LEAD' });
        assert.equal(reopen.status, 409, 'reopening counts toward the limit'); assert.equal(reopen.body.code, 'CLIENT_LIMIT');
        assert.equal((await call('PATCH', `/api/clients/${d.body.id}`, owner, { agentId: agent.id })).status, 200, "reassigning to an agent under the limit works");

        // CSV import honours both rules (the owner now has 1 open client, so 1 place is left)
        const imp = await call('POST', '/api/clients/import', owner, { rows: [
            { firstName: 'Imp', lastName: 'One', email: `imp1-${run}@example.com` },                       // no phone
            { firstName: 'Imp', lastName: 'Two', email: `imp2-${run}@example.com`, phone: '555-7002' },     // ok
            { firstName: 'Imp', lastName: 'Three', email: `imp3-${run}@example.com`, phone: '555-7003' },   // over the limit
        ] });
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        assert.equal(imp.body.created, 1);
        assert.equal(imp.body.errors.length, 2);
        assert.match(imp.body.errors[0].reason, /Phone/);
        assert.match(imp.body.errors[1].reason, /limit/i);

        // Visibility: 'all' lets the agent READ the whole book, but never edit other agents' clients
        await setPolicy({ crm: { maxClientsPerAgent: 0 } });
        assert.equal((await call('GET', `/api/clients/${b.body.id}`, agent.token)).status, 404, "default: an agent cannot see another agent's client");
        await setPolicy({ crm: { clientVisibility: 'all' } });
        assert.equal((await call('GET', `/api/clients/${b.body.id}`, agent.token)).status, 200, "'all': the agent can read it");
        const listed = await call('GET', `/api/clients?q=C${run}&limit=50`, agent.token);
        assert.ok(listed.body.total >= 2, 'and it shows in their list');
        assert.equal((await call('PATCH', `/api/clients/${b.body.id}`, agent.token, { notes: 'hijack' })).status, 403, 'but cannot edit it');
        assert.equal((await call('POST', `/api/clients/${b.body.id}/activities`, agent.token, { type: 'NOTE', content: 'hi' })).status, 403, 'or log activity on it');
        assert.equal((await call('PATCH', `/api/clients/${d.body.id}`, agent.token, { notes: 'mine' })).status, 200, 'their own client stays editable');
        await setPolicy({ crm: { clientVisibility: 'own' } });
        assert.equal((await call('GET', `/api/clients/${b.body.id}`, agent.token)).status, 404, 'back to own clients only');
    });

    await step('Properties policy is enforced: who creates, required fields, description length, photos before Active, photo limit', async () => {
        if (needsDb('Properties policy')) return;
        const owner = await register('proppol');
        const agent = await joinOrg(owner, 'propagent', 'AGENT');
        const setPolicy = async (body: unknown) => assert.equal((await call('PATCH', '/api/settings/policies', owner, body)).status, 200);
        const base = { address: '7 Policy St', city: 'New York', state: 'NY', zip: '10007', price: 900000, beds: 2, baths: 1 };

        // Who can create
        await setPolicy({ properties: { whoCanCreate: 'MANAGERS' } });
        const denied = await call('POST', '/api/properties', agent.token, base);
        assert.equal(denied.status, 403); assert.match(denied.body.error, /managers/i);
        assert.equal((await call('POST', '/api/properties', owner, base)).status, 201, 'managers still can');
        await setPolicy({ properties: { whoCanCreate: 'ALL_STAFF' } });
        assert.equal((await call('POST', '/api/properties', agent.token, { ...base, address: '8 Policy St' })).status, 201);

        // Required fields, description length, photos before Active
        await setPolicy({ properties: { requiredFields: ['sqft', 'description'], descriptionMaxChars: 100, photosRequiredToActivate: 2, maxPhotosPerListing: 3 } });
        const noSqft = await call('POST', '/api/properties', owner, { ...base, address: '9 Policy St' });
        assert.equal(noSqft.status, 400); assert.equal(noSqft.body.code, 'LISTING_POLICY'); assert.match(noSqft.body.error, /Square footage/);
        const wordy = await call('POST', '/api/properties', owner, { ...base, address: '9 Policy St', sqft: 900, description: 'x'.repeat(101) });
        assert.equal(wordy.status, 400); assert.match(wordy.body.error, /at most 100/);
        const early = await call('POST', '/api/properties', owner, { ...base, address: '9 Policy St', sqft: 900, description: 'Bright', status: 'ACTIVE' });
        assert.equal(early.status, 400); assert.equal(early.body.code, 'PHOTOS_REQUIRED');
        const made = await call('POST', '/api/properties', owner, { ...base, address: '9 Policy St', sqft: 900, description: 'Bright' });
        assert.equal(made.status, 201, JSON.stringify(made.body));
        assert.equal(made.body.status, 'COMING_SOON', 'without photos a new listing starts as Coming Soon');
        const pid = made.body.id as string;

        const photo = (n: number, type = 'image') => call('POST', '/api/media', owner, { url: `https://example.com/p${n}.jpg`, type, propertyId: pid });
        assert.equal((await photo(1)).status, 201);
        const tooSoon = await call('PATCH', `/api/properties/${pid}`, owner, { status: 'ACTIVE' });
        assert.equal(tooSoon.status, 400); assert.equal(tooSoon.body.code, 'PHOTOS_REQUIRED'); assert.match(tooSoon.body.error, /has 1/);
        assert.equal((await photo(2)).status, 201);
        assert.equal((await call('PATCH', `/api/properties/${pid}`, owner, { status: 'ACTIVE' })).status, 200, 'two photos: it can go Active');
        assert.equal((await photo(3)).status, 201);
        const fourth = await photo(4);
        assert.equal(fourth.status, 400); assert.equal(fourth.body.code, 'PHOTO_LIMIT');
        assert.equal((await photo(5, 'floorplan')).status, 201, 'floor plans are not photos');
        const blank = await call('PATCH', `/api/properties/${pid}`, owner, { description: '' });
        assert.equal(blank.status, 400); assert.equal(blank.body.code, 'LISTING_POLICY');
        assert.equal((await call('PATCH', `/api/properties/${pid}`, owner, { price: 910000 })).status, 200, 'other edits are unaffected');

        // Import: rows marked Active start as Coming Soon (with a warning); missing required fields are reported
        const imp = await call('POST', '/api/properties/import', owner, { rows: [
            { address: '20 Import Ave', price: 500000, sqft: 700, description: 'Sunny', status: 'Active' },
            { address: '21 Import Ave', price: 500000, description: 'No size' },
        ] });
        assert.equal(imp.status, 200, JSON.stringify(imp.body));
        assert.equal(imp.body.created, 1);
        assert.equal(imp.body.errors.length, 1); assert.match(imp.body.errors[0].reason, /Square footage/);
        assert.equal(imp.body.warnings.length, 1);
        const imported = await call('GET', '/api/properties?search=20%20Import', owner);
        assert.equal(imported.body.data[0].status, 'COMING_SOON');
    });

    await step('Appointments policy and preferences: double booking, buffer, auto-confirm, default length', async () => {
        if (needsDb('Appointments policy')) return;
        const owner = await register('apptpol');
        const agent = await joinOrg(owner, 'apptagent', 'AGENT');
        const MIN = 60 * 1000;
        const t0 = new Date(Math.floor((Date.now() + 3 * 24 * 60 * MIN) / MIN) * MIN);
        const at = (offsetMin: number) => new Date(t0.getTime() + offsetMin * MIN).toISOString();
        const book = (token: string, offsetMin: number, extra: Record<string, unknown> = {}) =>
            call('POST', '/api/appointments', token, { title: `Appt ${offsetMin}`, type: 'SHOWING', date: at(offsetMin), ...extra });

        assert.equal((await call('PATCH', '/api/settings/preferences', owner, { appointments: { defaultDurationMin: 30, autoConfirm: true } })).status, 200);
        const first = await book(owner, 0);
        assert.equal(first.status, 201, JSON.stringify(first.body));
        assert.equal(first.body.status, 'CONFIRMED', 'auto-confirm preference');
        assert.equal(first.body.durationMin, 30, 'default length preference');
        assert.equal((await book(owner, 2000, { durationMin: 90 })).body.durationMin, 90, 'an explicit length wins');

        // Policy off: overlapping is allowed
        const overlapOff = await book(owner, 10);
        assert.equal(overlapOff.status, 201);
        assert.equal((await call('DELETE', `/api/appointments/${overlapOff.body.id}`, owner)).status, 200);

        assert.equal((await call('PATCH', '/api/settings/policies', owner, { appointments: { preventDoubleBooking: true, bufferMinutes: 15 } })).status, 200);
        const clash = await book(owner, 20);
        assert.equal(clash.status, 409, JSON.stringify(clash.body)); assert.equal(clash.body.code, 'APPOINTMENT_CONFLICT');
        assert.equal(clash.body.conflict.id, first.body.id);
        assert.equal((await book(owner, 40)).status, 409, 'closer than the 15-minute buffer');
        const fits = await book(owner, 45);
        assert.equal(fits.status, 201, `exactly the buffer apart is fine: ${JSON.stringify(fits.body)}`);
        const forced = await book(owner, 10, { force: true });
        assert.equal(forced.status, 201, 'force: true books it anyway');

        // Another agent has their own calendar
        assert.equal((await book(agent.token, 0)).status, 201, 'a different agent is not in conflict');

        // Cancelled appointments no longer block the slot
        const day2 = await book(owner, 1440);
        assert.equal(day2.status, 201);
        assert.equal((await call('PATCH', `/api/appointments/${day2.body.id}`, owner, { status: 'CANCELLED' })).status, 200);
        assert.equal((await book(owner, 1440)).status, 201, 'the cancelled slot is free again');

        // Rescheduling is checked too
        const move = await call('PATCH', `/api/appointments/${fits.body.id}`, owner, { date: at(15) });
        assert.equal(move.status, 409, JSON.stringify(move.body));
        assert.equal((await call('PATCH', `/api/appointments/${fits.body.id}`, owner, { date: at(15), force: true })).status, 200);
        assert.equal((await call('PATCH', `/api/appointments/${fits.body.id}`, owner, { notes: 'just a note' })).status, 200, 'edits that do not move it are not re-checked');
    });

    await step('shared document packages: Elite creates links, viewers pass the gate, links can be revoked', async () => {
        const { gateError, linkSettings, linkUsable, normalizeEmail, isShareToken, newShareToken } = await import('../src/lib/shares');
        const now = new Date('2027-01-01T00:00:00Z');
        assert.equal(isShareToken(newShareToken()), true);
        assert.equal(isShareToken('../etc'), false);
        assert.deepEqual([linkUsable({ revokedAt: null, expiresAt: null }, now), linkUsable({ revokedAt: now, expiresAt: null }, now), linkUsable({ revokedAt: null, expiresAt: new Date(now.getTime() - 1) }, now)], [true, false, false]);
        assert.equal(normalizeEmail(' A@B.co '), 'a@b.co');
        const gate = { requireEmail: true, requireNda: true, recipientEmail: null };
        assert.deepEqual([gateError(gate, {}), gateError(gate, { email: 'x@y.z' }), gateError(gate, { email: 'x@y.z', ndaAccepted: true })], ['EMAIL_REQUIRED', 'NDA_REQUIRED', null]);
        assert.equal(gateError({ requireEmail: false, requireNda: false, recipientEmail: 'buyer@y.z' }, { email: 'other@y.z' }), 'WRONG_RECIPIENT', 'a link for one recipient opens only for them');
        assert.equal(gateError({ requireEmail: false, requireNda: false, recipientEmail: null }, {}), null);
        assert.deepEqual(linkSettings({ requireNda: true }, now), { error: 'Please enter the confidentiality agreement text' });
        assert.ok('error' in linkSettings({ expiresAt: '2026-01-01' }, now), 'an expiry in the past is refused');
        const defaults = linkSettings({}, now) as any;
        assert.deepEqual([defaults.requireEmail, defaults.watermark, defaults.allowDownload, defaults.requireNda], [true, true, false, false], 'safe defaults');

        if (needsDb('shared packages')) return;
        const owner = await register('share');
        // Grant Elite the way the system does (selfTier) before the server has cached this account
        await db().user.updateMany({ where: { email: `share-${run}@smoke.test` }, data: { selfTier: 'ELITE', tier: 'ELITE' } });
        const agent = await joinOrg(owner, 'share-agent', 'AGENT');
        const other = await register('share-other');

        const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
        const up = await uploadFile(owner, pdf, 'application/pdf', 'disclosure.pdf', 'PRIVATE');
        assert.equal(up.status, 201, JSON.stringify(up.body));
        const doc = await call('POST', '/api/documents', owner, { name: 'Disclosure.pdf', url: up.body.url, storageKey: up.body.storageKey, mimeType: 'application/pdf', type: 'DISCLOSURE' });
        assert.equal(doc.status, 201, JSON.stringify(doc.body));
        const otherUp = await uploadFile(other, pdf, 'application/pdf', 'x.pdf', 'PRIVATE');
        const otherDoc = await call('POST', '/api/documents', other, { name: 'X.pdf', url: otherUp.body.url, storageKey: otherUp.body.storageKey });

        const body = { title: 'Disclosure package', message: 'Please review', documentIds: [doc.body.id], requireNda: true, ndaText: 'I will keep this confidential.' };
        assert.equal((await call('POST', '/api/shares', other, { ...body, documentIds: [otherDoc.body.id] })).status, 403, 'sharing packages needs Elite');

        assert.equal((await call('POST', '/api/shares', owner, { ...body, documentIds: [otherDoc.body.id] })).status, 400, 'documents of another brokerage cannot be shared');
        assert.equal((await call('POST', '/api/shares', owner, { ...body, documentIds: [] })).status, 400);
        assert.equal((await call('POST', '/api/shares', owner, { ...body, ndaText: '' })).status, 400, 'an NDA needs its text');
        const created = await call('POST', '/api/shares', owner, body);
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const token = created.body.link.token as string;
        assert.equal(created.body.link.active, true);

        // The public page shows what is needed before opening, never a file address
        const pub = await call('GET', `/api/public/shares/${token}`);
        assert.equal(pub.status, 200, JSON.stringify(pub.body));
        assert.deepEqual([pub.body.title, pub.body.requireEmail, pub.body.requireNda, pub.body.ndaText, pub.body.allowDownload], ['Disclosure package', true, true, 'I will keep this confidential.', false]);
        assert.ok(!JSON.stringify(pub.body).includes('/api/uploads/'), 'no file address before the gate');
        assert.equal((await call('GET', '/api/public/shares/not-a-real-token')).status, 404);

        // The gate: email and NDA first
        assert.equal((await call('POST', `/api/public/shares/${token}/view`, undefined, {})).body.code, 'EMAIL_REQUIRED');
        assert.equal((await call('POST', `/api/public/shares/${token}/view`, undefined, { email: 'buyer@example.com' })).body.code, 'NDA_REQUIRED');
        const view = await call('POST', `/api/public/shares/${token}/view`, undefined, { email: 'Buyer@Example.com', ndaAccepted: true });
        assert.equal(view.status, 201, JSON.stringify(view.body));
        assert.equal(view.body.files.length, 1);
        assert.equal(view.body.files[0].downloadUrl, null, 'downloads are off by default');
        const file = await fetch(view.body.files[0].url);
        assert.equal(file.status, 200, 'the signed address serves the document');
        const fresh = await call('POST', `/api/public/shares/${token}/files`, undefined, { session: view.body.session });
        assert.equal(fresh.status, 200);
        assert.equal((await call('POST', `/api/public/shares/${token}/files`, undefined, { session: newShareToken() })).status, 401);

        // Time per page: reports add up, one report counts at most 60 seconds, bad reports are refused
        const report = (b: Record<string, unknown>) => call('POST', `/api/public/shares/${token}/pages`, undefined, { session: view.body.session, docId: doc.body.id, ...b });
        assert.equal((await report({ page: 1, seconds: 15 })).status, 200);
        assert.equal((await report({ page: 1, seconds: 15 })).status, 200);
        assert.equal((await report({ page: 2, seconds: 600 })).status, 200);
        assert.equal((await report({ page: 0, seconds: 5 })).status, 400);
        assert.equal((await report({ page: 1, seconds: -5 })).status, 400);
        assert.equal((await report({ page: 1, seconds: 5, docId: otherDoc.body.id })).status, 400, 'only documents of this package');
        assert.equal((await call('POST', `/api/public/shares/${token}/pages`, undefined, { session: newShareToken(), docId: doc.body.id, page: 1, seconds: 5 })).status, 401);
        const { addPageSeconds } = await import('../src/lib/shares');
        assert.deepEqual(addPageSeconds({ d: { '1': 10 } }, 'd', 1, 90), { pages: { d: { '1': 70 } }, added: 60 });

        // The first view of the link notified the person who shared it, once
        const opened = async () => ((await call('GET', '/api/notifications', owner)).body?.notifications ?? (await call('GET', '/api/notifications', owner)).body ?? [])
            .filter((n: any) => /Shared package opened/.test(n.title)).length;
        assert.equal(await opened(), 1, 'first open notifies');
        assert.equal((await call('POST', `/api/public/shares/${token}/view`, undefined, { email: 'buyer2@example.com', ndaAccepted: true })).status, 201);
        assert.equal(await opened(), 1, 'later views do not notify again');

        // The agent sees the view; a colleague who is not a manager does not see the package; another brokerage never does
        const detail = await call('GET', `/api/shares/${created.body.id}`, owner);
        assert.equal(detail.status, 200);
        const firstView = detail.body.links[0].views.find((v: any) => v.viewerEmail === 'buyer@example.com');
        assert.ok(firstView, 'the view is recorded with the email');
        assert.deepEqual([firstView.pages?.[doc.body.id]?.['1'], firstView.pages?.[doc.body.id]?.['2'], firstView.totalSeconds], [30, 60, 90], 'seconds per page and in total');
        assert.ok(firstView.ndaAcceptedAt, 'the NDA acceptance time is recorded');
        assert.equal((await call('GET', `/api/shares/${created.body.id}`, agent.token)).status, 404);
        assert.equal((await call('GET', '/api/shares', agent.token)).body.length, 0);
        assert.equal((await call('GET', `/api/shares/${created.body.id}`, other)).status, 404);

        // A second link for one recipient only
        const second = await call('POST', `/api/shares/${created.body.id}/links`, owner, { recipientEmail: 'lawyer@example.com', requireEmail: false, allowDownload: true });
        assert.equal(second.status, 201, JSON.stringify(second.body));
        assert.equal((await call('POST', `/api/public/shares/${second.body.token}/view`, undefined, { email: 'someone@example.com' })).body.code, 'WRONG_RECIPIENT');
        const lawyer = await call('POST', `/api/public/shares/${second.body.token}/view`, undefined, { email: 'lawyer@example.com' });
        assert.equal(lawyer.status, 201);
        assert.ok(lawyer.body.files[0].downloadUrl, 'downloads when the agent allowed them');

        // Revoked links look like they never existed
        assert.equal((await call('PATCH', `/api/shares/links/${created.body.link.id}`, agent.token, { revoked: true })).status, 404, 'only the owner or a manager can revoke');
        assert.equal((await call('PATCH', `/api/shares/links/${created.body.link.id}`, owner, { revoked: true })).status, 200);
        assert.equal((await call('GET', `/api/public/shares/${token}`)).status, 404);
        assert.equal((await call('POST', `/api/public/shares/${token}/files`, undefined, { session: view.body.session })).status, 404);

        // Deleting the document removes it from the package; deleting the package removes its links
        assert.equal((await call('DELETE', `/api/shares/${created.body.id}`, owner)).status, 200);
        assert.equal((await call('GET', `/api/public/shares/${second.body.token}`)).status, 404);
    });

    await step('file storage limit per brokerage: default sizes, override, and usage', async () => {
        const { uploadQuotaBytes, fitsQuota } = await import('../src/lib/quota');
        const mb = 1024 * 1024;
        assert.deepEqual([uploadQuotaBytes(true, {}), uploadQuotaBytes(false, {}), uploadQuotaBytes(false, { UPLOAD_QUOTA_MB: '50' }), uploadQuotaBytes(true, { UPLOAD_QUOTA_MB: '0' }), uploadQuotaBytes(false, { UPLOAD_QUOTA_MB: 'x' })], [5120 * mb, 300 * mb, 50 * mb, null, 300 * mb]);
        assert.deepEqual([fitsQuota(0, 10, 10), fitsQuota(5, 6, 10), fitsQuota(1e12, 1, null)], [true, false, true]);
        const owner = await register('quota');
        const before = await call('GET', '/api/uploads/usage', owner);
        assert.equal(before.status, 200, JSON.stringify(before.body));
        assert.equal(before.body.usedBytes, 0);
        const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
        assert.equal((await uploadFile(owner, pdf, 'application/pdf', 'q.pdf', 'PRIVATE')).status, 201);
        const after = await call('GET', '/api/uploads/usage', owner);
        assert.equal(after.body.usedBytes, pdf.byteLength, 'usage counts what was stored');
        assert.equal((await call('GET', '/api/uploads/usage')).status, 401);
    });

    await step('Documents policy is enforced: allowed formats and file size limit', async () => {
        if (needsDb('Documents policy')) return;
        const owner = await register('docpol');
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
        const smallPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
        const bigPdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2 * 1024 * 1024, 0x20), Buffer.from('\n%%EOF')]);

        assert.equal((await uploadFile(owner, png, 'image/png', 'scan.png', 'PRIVATE')).status, 201, 'default: images are fine');
        assert.equal((await call('PATCH', '/api/settings/policies', owner, { documents: { allowedFormats: ['pdf'], maxFileSizeMb: 1 } })).status, 200);
        const wrong = await uploadFile(owner, png, 'image/png', 'scan.png', 'PRIVATE');
        assert.equal(wrong.status, 400); assert.equal(wrong.body.code, 'FORMAT_NOT_ALLOWED'); assert.match(wrong.body.error, /PDF/);
        const big = await uploadFile(owner, bigPdf, 'application/pdf', 'big.pdf', 'PRIVATE');
        assert.equal(big.status, 413); assert.equal(big.body.code, 'FILE_TOO_LARGE'); assert.match(big.body.error, /1 MB/);
        assert.equal((await uploadFile(owner, smallPdf, 'application/pdf', 'ok.pdf', 'PRIVATE')).status, 201, 'a small PDF passes');
        assert.equal((await uploadFile(owner, png, 'image/png', 'photo.png', 'PUBLIC')).status, 201, 'listing photos are not affected by the document policy');
        assert.equal((await call('PATCH', '/api/settings/policies', owner, { documents: { allowedFormats: ['pdf', 'image'] } })).status, 200);
        assert.equal((await uploadFile(owner, png, 'image/png', 'scan2.png', 'PRIVATE')).status, 201, 'allowing images again works');
    });

    await step('Finance policy: leaderboard privacy and fiscal year start', async () => {
        if (needsDb('Finance policy')) return;
        const owner = await register('finpol');
        const agent = await joinOrg(owner, 'finagent', 'AGENT');
        const closedDeal = async (token: string, label: string, price: number) => {
            const p = await call('POST', '/api/properties', token, { address: `${label} Fin St`, city: 'New York', state: 'NY', zip: '10001', price, beds: 1, baths: 1 });
            assert.equal(p.status, 201, JSON.stringify(p.body));
            const c = await call('POST', '/api/clients', token, { firstName: 'Fin', lastName: label });
            assert.equal(c.status, 201, JSON.stringify(c.body));
            const t = await call('POST', '/api/transactions', token, { propertyId: p.body.id, clientId: c.body.id, price, status: 'CLOSED' });
            assert.equal(t.status, 201, JSON.stringify(t.body));
            return t.body.id as string;
        };
        const payAt = async (transactionId: string, paidAt: Date) => {
            const r = await db().commission.updateMany({ where: { transactionId }, data: { status: 'PAID', paidAt } });
            assert.equal(r.count, 1, 'the closed deal created one commission');
        };
        const now = new Date();
        await payAt(await closedDeal(owner, 'Own', 200000), now);          // gross 6,000
        await payAt(await closedDeal(agent.token, 'Ag1', 100000), now);    // gross 3,000
        const oldDeal = await closedDeal(agent.token, 'Ag2', 300000);      // gross 9,000, paid 40 days ago
        const old = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000);
        await payAt(oldDeal, old);

        // Leaderboard privacy
        const open = await call('GET', '/api/finance/metrics', agent.token);
        assert.equal(open.status, 200, JSON.stringify(open.body));
        assert.equal(open.body.grossHidden, false);
        assert.ok(open.body.leaderboard.every((r: any) => typeof r.gross === 'number'), 'default: everyone sees production');
        assert.equal((await call('PATCH', '/api/settings/policies', owner, { finance: { showAgentGross: false } })).status, 200);
        const hidden = await call('GET', '/api/finance/metrics', agent.token);
        assert.equal(hidden.body.grossHidden, true);
        const rows = hidden.body.leaderboard as { userId: string; gross: number | null; rank: number }[];
        assert.equal(rows.length, 2, 'ranks stay visible');
        assert.equal(rows.find(r => r.userId === agent.id)!.gross !== null, true, 'own production is always visible');
        assert.equal(rows.find(r => r.userId !== agent.id)!.gross, null, "other agents' production is hidden");
        const mgr = await call('GET', '/api/finance/metrics', owner);
        assert.equal(mgr.body.grossHidden, false, 'management still sees everything');
        assert.ok(mgr.body.leaderboard.every((r: any) => typeof r.gross === 'number'));

        // Fiscal year: starting this month leaves out the commission paid 40 days ago
        const janFirst = new Date(now.getFullYear(), 0, 1);
        const calendarYearExpected = 3000 + (old >= janFirst ? 9000 : 0);
        assert.equal(open.body.ytdGross, calendarYearExpected, 'default fiscal year = calendar year');
        assert.equal((await call('PATCH', '/api/settings/policies', owner, { finance: { fiscalYearStartMonth: now.getMonth() + 1 } })).status, 200);
        const fy = await call('GET', '/api/finance/metrics', agent.token);
        assert.equal(fy.body.ytdGross, 3000, 'only commissions paid since the fiscal year start are counted');
    });

    console.log(`\nAll ${passed} smoke checks passed.`);
}

main()
    .then(() => sharedPrisma?.$disconnect())
    .catch(err => {
        console.error(err);
        process.exit(1);
    });
