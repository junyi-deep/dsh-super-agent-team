import { nonTextContentFallback } from "../../domain/session/assistant-content.js";
/** Allocate native blocks in ACP delivery order for one prompt. */
export class ReplySegments {
    nextIndex;
    emit;
    segment;
    omissions = [];
    omissionsTruncated = false;
    constructor(nextIndex, emit) {
        this.nextIndex = nextIndex;
        this.emit = emit;
    }
    get position() {
        return this.nextIndex;
    }
    breakContent() {
        this.segment = undefined;
    }
    /** Declined steering can rejoin the old delta only while this exact boundary
     * is untouched. Even an activity without a content block supersedes it. */
    holdSteeringBoundary() {
        const previous = this.segment;
        const boundary = { kind: 'steering' };
        this.segment = boundary;
        return () => {
            if (this.segment === boundary)
                this.segment = previous;
        };
    }
    delta(kind, text, messageId) {
        if (this.segment?.kind !== kind ||
            (messageId != null && this.segment.messageId !== undefined && this.segment.messageId !== messageId)) {
            this.segment = { kind, index: this.nextIndex++ };
        }
        if (messageId != null)
            this.segment.messageId = messageId;
        this.emit({ type: kind === 'text' ? 'text-delta' : 'reasoning-delta', index: this.segment.index, text });
    }
    text(text, messageId) {
        this.delta('text', text, messageId);
    }
    thought(content, messageId) {
        if (content.type === 'text') {
            this.delta('reasoning', content.text, messageId);
            return;
        }
        this.noteOmission(content.type, 'non-text ACP thought content was omitted from the safe reasoning preview');
        this.delta('reasoning', `[ACP ${content.type} reasoning content omitted.]`, messageId);
    }
    image(attachment) {
        this.breakContent();
        const index = this.nextIndex++;
        this.emit({ type: 'block-start', index, blockType: 'image' });
        this.emit({ type: 'block-end', index, block: { type: 'image', attachment } });
    }
    fallback(content) {
        this.breakContent();
        this.noteOmission(content.type, 'non-text ACP answer content was rendered with a safe text fallback');
        this.emit({ type: 'text-delta', index: this.nextIndex++, text: `\n\n${nonTextContentFallback(content)}\n\n` });
    }
    noteOmission(type, reason) {
        if (this.omissions.length < 32)
            this.omissions.push({ type, reason });
        else
            this.omissionsTruncated = true;
    }
    get degradation() {
        if (this.omissions.length === 0)
            return undefined;
        return {
            code: 'unsupported-chunk-content',
            items: this.omissions,
            keptPreviewChars: 0,
            truncated: this.omissionsTruncated,
        };
    }
}
//# sourceMappingURL=reply-segments.js.map