/** caps 为 null（无握手数据）时广告门控行的统一说明。 */
const UNKNOWN_ADVERTISEMENT_NOTE = 'agent capabilities unknown (no successful probe handshake)';
/** session/close、session/delete 未广告时的兜底说明（既定降级口径）。 */
const CLEANUP_FALLBACK_NOTE = 'not advertised; probe session leftovers fall back to process teardown';
/**
 * 广告门控行：advertised === true → supported；false → unsupported（带该行
 * 专属的未广告说明）；null（无握手数据）→ unsupported + 统一未知说明。
 */
function gatedRow(id, advertised, adapterPath, notAdvertisedNote) {
    if (advertised === true)
        return { id, advertised, adapterPath, hostSeam: null, status: 'supported' };
    const note = advertised === null ? UNKNOWN_ADVERTISEMENT_NOTE : notAdvertisedNote;
    return {
        id,
        advertised,
        adapterPath,
        hostSeam: null,
        status: 'unsupported',
        ...(note === undefined ? {} : { note }),
    };
}
/**
 * 尚无稳定 DSH 输入 seam 的 prompt 内容行。广告与否端到端均 unsupported；
 * advertised === true 时说明缺的是插件/宿主桥，而不是 Agent 能力。
 */
function textOnlyRow(id, advertised, blockKind) {
    return {
        id,
        advertised,
        adapterPath: 'text-only-block',
        hostSeam: null,
        status: 'unsupported',
        ...(advertised === true
            ? {
                note: `the agent advertises ${blockKind} input, but DSH does not expose a stable typed input seam for it; ` +
                    'sending is blocked before the Agent receives a prompt',
            }
            : {}),
    };
}
function imageRow(advertised, available) {
    if (advertised === true && available) {
        return {
            id: 'promptImage',
            advertised,
            adapterPath: 'durable-attachment-to-inline-image',
            hostSeam: 'attachments',
            status: 'supported',
        };
    }
    return {
        id: 'promptImage',
        advertised,
        adapterPath: 'durable-attachment-to-inline-image',
        hostSeam: available ? 'attachments' : null,
        status: 'unsupported',
        note: advertised === null
            ? UNKNOWN_ADVERTISEMENT_NOTE
            : advertised === false
                ? 'the agent did not advertise image prompt support'
                : 'DSH durable attachment storage is not available on this host',
    };
}
/**
 * 计算端到端能力矩阵（每行三列事实齐备，行集与顺序恒定）：
 * 九个 Agent 广告能力行。caps 为 null 时广告列
 * 全 null，status 按 adapter/host 事实照常给出（矩阵不因缺广告数据而空缺）。
 */
export function acpCapabilityMatrix(caps, host = { imageInput: false }) {
    const advertised = (key) => (caps === null ? null : caps[key]);
    return [
        gatedRow('loadSession', advertised('loadSession'), 'resume-staging'),
        {
            id: 'sessionList',
            advertised: advertised('sessionList'),
            adapterPath: 'bound-session-id',
            hostSeam: null,
            status: 'unsupported',
            note: caps === null
                ? UNKNOWN_ADVERTISEMENT_NOTE
                : 'The adapter resumes or loads a bound session by ID without listing Agent sessions.',
        },
        // probe 会话清理；未广告 = 探测会话可能残留，进程拆除兜底
        gatedRow('sessionClose', advertised('sessionClose'), 'probe-cleanup', CLEANUP_FALLBACK_NOTE),
        gatedRow('sessionDelete', advertised('sessionDelete'), 'probe-cleanup', CLEANUP_FALLBACK_NOTE),
        imageRow(advertised('promptImage'), host.imageInput),
        textOnlyRow('promptAudio', advertised('promptAudio'), 'audio'),
        textOnlyRow('promptEmbeddedContext', advertised('promptEmbeddedContext'), 'embedded-context'),
        {
            id: 'mcpHttp',
            advertised: advertised('mcpHttp'),
            adapterPath: 'streamable-http',
            hostSeam: null,
            status: caps?.mcpHttp === true ? 'supported' : 'unsupported',
            note: caps === null
                ? UNKNOWN_ADVERTISEMENT_NOTE
                : caps.mcpHttp
                    ? 'A session with a DSH tool bridge can use HTTP. The tools available depend on that session.'
                    : 'A session with a DSH tool bridge uses stdio when the Agent omits HTTP support.',
        },
        {
            id: 'mcpSse',
            advertised: advertised('mcpSse'),
            adapterPath: 'http-or-stdio',
            hostSeam: null,
            status: 'unsupported',
            note: 'The DSH session tool bridge uses HTTP or stdio.',
        },
    ];
}
//# sourceMappingURL=capability-matrix.js.map