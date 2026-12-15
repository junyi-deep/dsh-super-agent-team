import { addMission } from './missions.js';
import { z } from 'zod';
import { applyCommand, need, member, requireLevel } from './board.js';
import { command } from '../shared/schema.js';
const proposal = z.strictObject({
    tasks: z
        .array(z.strictObject({
        unit: z.string().optional(),
        title: z.string(),
        sid: z.string(),
        text: z.string(),
        files: z.array(z.string()).optional(),
        after: z.array(z.int().nonnegative()).max(16).optional(),
    }))
        .min(1)
        .max(16),
});
export function planningPrompt(t) {
    const workers = t.members
        .filter((m) => m.level === 'work' || m.level === 'manage')
        .map(({ sid, role, wid }) => ({ sid, role, wid }));
    return [
        '请按 1–5 个可验收交付物规划当前团队目标。同一交付物的多个步骤使用相同的 unit，禁止递归派单。只输出一个 JSON 对象，不调用工具，不执行任何任务。最多 16 项，after 是前置任务从 0 开始的下标，只能指向之前的项。仅选择下列成员的 sid。',
        '执行者只收到自己的步骤。text 必须包含必要上下文、具体要求和用户限制，不包含编队或派发操作。',
        JSON.stringify(workers),
        '{"tasks":[{"unit":"交付物","title":"步骤名","sid":"成员 ID","text":"要求与验收条件","files":["目录"],"after":[]}]}',
        '目标：' + t.goal,
    ].join('\n');
}
// Treat model output as untrusted data. This path can only draft ordinary tasks,
// never import a command, grant membership, create sessions or grant approval.
export function importPlan(s, t, actor, raw) {
    need(actor === t.leader && !t.paused && t.mode !== 'manual');
    requireLevel(member(t, actor), 'manage');
    const json = raw
        .trim()
        .replace(/^```(?:json)?\s*/, '')
        .replace(/\s*```$/, '');
    const value = proposal.parse(JSON.parse(json));
    const catalog = {
        workspaces: [],
        providers: [],
        sessions: t.members.map((m) => ({
            id: m.sid,
            wid: m.wid,
            provider: m.provider,
            model: m.model,
            title: m.role,
            child: false,
            archived: false,
            running: false,
            pending: 0,
        })),
    };
    const draft = structuredClone(t);
    const isolated = { ...s, teams: [draft], jobs: [...s.jobs] };
    const mission = addMission(draft, t.goal);
    const ids = [];
    for (const task of value.tasks) {
        const deps = (task.after ?? []).map((i) => need(ids[i], '无效的前置任务'));
        const id = applyCommand(isolated, catalog, command.parse({
            action: 'task',
            team: t.id,
            mission,
            unit: task.unit,
            title: task.title,
            sid: task.sid,
            text: task.text,
            files: task.files,
            review: 'human',
            deps,
        }), actor);
        ids.push(id);
    }
    t.tasks = draft.tasks;
    t.missions = draft.missions;
}
//# sourceMappingURL=planning.js.map