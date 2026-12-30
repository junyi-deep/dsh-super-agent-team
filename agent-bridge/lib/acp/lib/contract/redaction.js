/*! @deepseek-ai/dsh-util-text-secrets
MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
// node_modules/.pnpm/@deepseek-ai+dsh-util-text-secrets@0.4.0-rc.1_@deepseek-ai+cordis@4.3.0/node_modules/@deepseek-ai/dsh-util-text-secrets/lib/index.js
const prefixed = (literal, shape, run, min, max = 0) => ({
	literal,
	kind: 2,
	shape,
	run,
	min,
	max
});
/** Every prefixed format matches more than the 8 characters a mask leaves readable. */
const CREDENTIAL_FORMATS = [
	{
		literal: "-----BEGIN ",
		kind: 0,
		shape: 0,
		run: 0,
		min: 0,
		max: 0
	},
	{
		literal: "://",
		kind: 1,
		shape: 0,
		run: 0,
		min: 0,
		max: 0
	},
	prefixed("sk-", 2, 1, 20),
	prefixed("AIza", 3, 1, 35),
	prefixed("ghp_", 0, 2, 36),
	prefixed("gho_", 0, 2, 36),
	prefixed("ghu_", 0, 2, 36),
	prefixed("ghs_", 0, 2, 36),
	prefixed("ghr_", 0, 2, 36),
	prefixed("github_pat_", 0, 4, 22),
	prefixed("glpat-", 0, 1, 20),
	prefixed("npm_", 0, 2, 36),
	prefixed("hf_", 0, 2, 30),
	prefixed("AKIA", 1, 16, 16, 16),
	prefixed("ASIA", 1, 16, 16, 16),
	prefixed("LTAI", 1, 2, 12, 20),
	prefixed("AKID", 1, 2, 28, 36),
	prefixed("xoxa-", 0, 8, 10),
	prefixed("xoxb-", 0, 8, 10),
	prefixed("xoxp-", 0, 8, 10),
	prefixed("xoxr-", 0, 8, 10),
	prefixed("xoxs-", 0, 8, 10),
	prefixed("sk_live_", 0, 2, 16),
	prefixed("sk_test_", 0, 2, 16),
	prefixed("rk_live_", 0, 2, 16),
	prefixed("rk_test_", 0, 2, 16),
	prefixed("whsec_", 0, 2, 24),
	prefixed("eyJ", 4, 1, 8, 2048)
];
/** Lookup tables derived from the credential formats, built once on first use. */
let tables;
/**
* The tables for `CREDENTIAL_FORMATS`; the first call builds them.
* @returns the shared, read-only tables.
*/
function formatTables() {
	tables ??= buildTables();
	return tables;
}
function buildTables() {
	const formats = CREDENTIAL_FORMATS;
	const literals = formats.map((f) => f.literal);
	const { ending, sharedEndings } = endingTables(literals);
	return {
		classes: charClasses(),
		literals,
		literalLength: Uint8Array.from(literals, (literal) => literal.length),
		literalKind: Uint8Array.from(formats, (f) => f.kind),
		literalShape: Uint8Array.from(formats, (f) => f.shape),
		literalRun: Uint16Array.from(formats, (f) => f.run),
		literalMin: Int32Array.from(formats, (f) => f.min),
		literalMax: Int32Array.from(formats, (f) => f.max),
		literalOverlap: Uint8Array.from(literals, (literal) => overlap(literal, literals)),
		prefixSource: alternation(literals),
		ending,
		sharedEndings
	};
}
function charClasses() {
	const classes = /* @__PURE__ */ new Uint16Array(128);
	for (let code = 0; code < 128; code++) {
		const upper = code >= 65 && code <= 90;
		const lower = code >= 97 && code <= 122;
		const digit = code >= 48 && code <= 57;
		const alnum = upper || lower || digit;
		const authority = !(code >= 9 && code <= 13 || code === 32 || code === 47 || code === 64 || code === 63 || code === 35);
		classes[code] = (alnum || code === 95 || code === 45 ? 1 : 0) | (alnum ? 2 : 0) | (alnum || code === 95 ? 4 : 0) | (alnum || code === 45 ? 8 : 0) | (upper || digit ? 16 : 0) | (upper || digit || code === 32 ? 32 : 0) | (lower || digit || code === 43 || code === 46 || code === 45 ? 64 : 0) | (lower ? 128 : 0) | (authority && code !== 58 ? 256 : 0) | (authority ? 512 : 0);
	}
	return classes;
}
function overlap(literal, literals) {
	for (let size = literal.length - 1; size > 0; size--) {
		const suffix = literal.slice(-size);
		if (literals.some((other) => other.startsWith(suffix))) return size;
	}
	return 0;
}
function endingTables(literals) {
	const ending = /* @__PURE__ */ new Int8Array(16384);
	const sharedEndings = [];
	literals.forEach((literal, index) => {
		const key = literal.charCodeAt(literal.length - 2) * 128 + literal.charCodeAt(literal.length - 1);
		const existing = ending[key];
		if (existing === 0) {
			ending[key] = index + 1;
			return;
		}
		if (existing > 0) {
			sharedEndings[key] = [existing - 1];
			ending[key] = -1;
		}
		sharedEndings[key].push(index);
	});
	return {
		ending,
		sharedEndings
	};
}
const escape = (literal) => literal.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");
/** Literal alternatives grouped by shared leading characters; groups only factor literals and add no quantifier. */
function alternation(literals) {
	const groups = /* @__PURE__ */ new Map();
	for (const literal of literals) groups.set(literal.charAt(0), [...groups.get(literal.charAt(0)) ?? [], literal.slice(1)]);
	return [...groups].map(([head, tails]) => tails.length === 1 ? escape(head + tails.join("")) : `${escape(head)}(?:${alternation(tails)})`).join("|");
}
/**
* Prefix-pruned, linear credential scanning that allocates nothing. A
* literal-only alternation finds each place a format can begin and resumes
* inside a literal that can overlap the next one. Format checks are bounded
* character comparisons and sticky `[class]*` runs, which end at the first
* character outside the class and leave nothing to backtrack into. Run ends,
* the next digit, and the next key-block `END` line are memoized per text
* across queries, so each is measured once per text.
*/
/** The name of a literal kind. */
function kindName(kind) {
	if (kind === 0) return "private-key";
	return kind === 1 ? "address-password" : "prefixed-key";
}
const KEY_SLOTS = 0;
const KEY_NEXT = 8;
const ALNUM_SLOT = 9;
const WORD_SLOT = 11;
const ALNUM_DASH_SLOT = 13;
const UPPER_ALNUM_SLOT = 15;
const USER_SLOT = 17;
const PASSWORD_SLOT = 19;
const DIGIT_FROM = 21;
const DIGIT_AT = 22;
const BLOCK_FROM = 23;
const BLOCK_END_START = 24;
const BLOCK_END = 25;
/** Start of the password that the last address check accepted. */
const CANDIDATE_START = 26;
const MEMO_SIZE = 27;
/** `\s` above ASCII. */
function isWideSpace(code) {
	return code === 160 || code === 5760 || code >= 8192 && code <= 8202 || code === 8232 || code === 8233 || code === 8239 || code === 8287 || code === 12288 || code === 65279;
}
/** Offset after the run that sticky `pattern` matches at `start`. */
function runEnd(pattern, text, start) {
	pattern.lastIndex = start;
	pattern.test(text);
	return pattern.lastIndex;
}
/**
* One caller's scanning state: the format tables, its own patterns, a memo of the last queried
* text, which it keeps until a query for another text, and the range of the last successful
* {@link CredentialScanner.find}. Queries are synchronous and never re-enter, so the patterns'
* cursors are never shared; one instance serves one caller at a time.
*/
var CredentialScanner = class {
	/** First offset of the range the last successful `find` reported. */
	start = -1;
	/** Offset after that range. */
	end = -1;
	/** Format of that range's earliest candidate. */
	kind = "prefixed-key";
	/** Whether that range includes a private key block: every `private-key` range, and any other range a block joined. */
	privateKey = false;
	classes;
	literals;
	literalLength;
	literalKind;
	literalShape;
	literalMin;
	literalMax;
	literalOverlap;
	ending;
	sharedEndings;
	/** Memo slot of each prefixed format's run class; 0 for `[A-Za-z0-9_-]`, which has four. */
	literalSlot;
	literalPattern;
	prefixes;
	keyRun = /[A-Za-z0-9_-]*/y;
	userRun = /[^\s/:@?#]*/y;
	passwordRun = /[^\s/@?#]*/y;
	nonDigits = /\D*/y;
	memo = new Int32Array(MEMO_SIZE).fill(-1);
	text = "";
	constructor() {
		const tables = formatTables();
		this.classes = tables.classes;
		this.literals = tables.literals;
		this.literalLength = tables.literalLength;
		this.literalKind = tables.literalKind;
		this.literalShape = tables.literalShape;
		this.literalMin = tables.literalMin;
		this.literalMax = tables.literalMax;
		this.literalOverlap = tables.literalOverlap;
		this.ending = tables.ending;
		this.sharedEndings = tables.sharedEndings;
		this.prefixes = new RegExp(tables.prefixSource, "g");
		const patterns = /* @__PURE__ */ new Map([
			[2, [ALNUM_SLOT, /[A-Za-z0-9]*/y]],
			[4, [WORD_SLOT, /\w*/y]],
			[8, [ALNUM_DASH_SLOT, /[A-Za-z0-9-]*/y]],
			[16, [UPPER_ALNUM_SLOT, /[A-Z0-9]*/y]]
		]);
		this.literalSlot = Uint8Array.from(tables.literalRun, (run) => patterns.get(run)?.[0] ?? 0);
		this.literalPattern = Array.from(tables.literalRun, (run) => patterns.get(run)?.[1] ?? this.keyRun);
	}
	/**
	* Find the nearest credential at or after `from` and record it in `start`, `end`, `kind`, and
	* `privateKey`. Overlapping candidates of any format join the earliest one, so no credential is
	* reported in part. Candidates arrive in start order; an address password waits until the scan
	* passes its start, and no other `://` can occur before then, because a user name and a password
	* exclude `/`. A password that starts inside a range also ends inside it: the range holds the `:`
	* before the password, so it is a key block, whose `END` line has spaces, or one that runs to the
	* end of the text.
	* @param text - the complete original text.
	* @param from - the query offset.
	* @returns whether a credential starts at or after `from`; false leaves the recorded range as it was.
	*/
	find(text, from) {
		if (text !== this.text) {
			this.memo.fill(-1);
			this.text = text;
		}
		const prefixes = this.prefixes;
		const length = text.length;
		let start = -1;
		let end = -1;
		let kind = 2;
		let plain = true;
		let deferredEnd = this.addressBefore(from);
		let deferredStart = deferredEnd < 0 ? -1 : this.slot(CANDIDATE_START);
		prefixes.lastIndex = from;
		while (prefixes.test(text)) {
			const literalEnd = prefixes.lastIndex;
			const literal = this.literalEndingAt(literalEnd);
			const at = literalEnd - this.literalLength[literal];
			prefixes.lastIndex = literalEnd - this.literalOverlap[literal];
			if (deferredStart >= 0 && deferredStart <= at) {
				if (start < 0) {
					start = deferredStart;
					end = deferredEnd;
					kind = 1;
				} else if (deferredStart >= end) break;
				deferredStart = -1;
			}
			if (start >= 0 && (at >= end || end === length)) break;
			const literalKind = this.literalKind[literal];
			if (literalKind === 1) {
				deferredEnd = this.addressPassword(at);
				deferredStart = deferredEnd < 0 ? -1 : this.slot(CANDIDATE_START);
				continue;
			}
			const candidateEnd = literalKind === 0 ? this.keyBlockEnd(at) : this.prefixedEnd(literal, at);
			if (candidateEnd < 0) continue;
			if (start < 0) {
				start = at;
				end = candidateEnd;
				kind = literalKind;
				plain = literalKind === 2;
			} else if (candidateEnd > end) {
				end = candidateEnd;
				if (literalKind !== 2) plain = false;
			}
		}
		if (start < 0 && deferredStart >= 0) {
			start = deferredStart;
			end = deferredEnd;
			kind = 1;
		}
		if (start < 0) return false;
		this.start = start;
		this.end = end;
		this.kind = kindName(kind);
		this.privateKey = !plain;
		return true;
	}
	/** Memo entry at `index`; the layout keeps every index inside the array. */
	slot(index) {
		return this.memo[index];
	}
	/** `\w` at `index`; out of range is not a word character. */
	isWordAt(index) {
		const code = this.text.charCodeAt(index);
		return code < 128 && (this.classes[code] & 4) !== 0;
	}
	/** `[^\s/:@?#]` for one UTF-16 code unit; NaN, read out of range, is not one. */
	isUserCode(code) {
		return code < 128 ? (this.classes[code] & 256) !== 0 : code === code && !isWideSpace(code);
	}
	/** Index of the literal the prefix scan matched ending at `end`; one literal sharing the ending matches, so the last needs no check. */
	literalEndingAt(end) {
		const text = this.text;
		const key = text.charCodeAt(end - 2) * 128 + text.charCodeAt(end - 1);
		const literal = this.ending[key];
		if (literal > 0) return literal - 1;
		const shared = this.sharedEndings[key];
		let index = 0;
		for (; index < shared.length - 1; index++) {
			const candidate = shared[index];
			if (text.startsWith(this.literals[candidate], end - this.literalLength[candidate])) break;
		}
		return shared[index];
	}
	/** End of the `[A-Za-z0-9_-]*` run at `start`, through four memo pairs replaced in turn. */
	keyRunEnd(start) {
		for (let slot = KEY_SLOTS; slot < KEY_NEXT; slot += 2) if (this.slot(slot) <= start && start <= this.slot(slot + 1)) return this.slot(slot + 1);
		const end = runEnd(this.keyRun, this.text, start);
		const next = this.slot(KEY_NEXT) + 1 & 3;
		this.memo[KEY_NEXT] = next;
		this.memo[KEY_SLOTS + 2 * next] = start;
		this.memo[KEY_SLOTS + 2 * next + 1] = end;
		return end;
	}
	/** End of the run `pattern` matches at `start`, through the memo pair at `slot`. */
	memoRunEnd(pattern, start, slot) {
		if (this.slot(slot) <= start && start <= this.slot(slot + 1)) return this.slot(slot + 1);
		const end = runEnd(pattern, this.text, start);
		this.memo[slot] = start;
		this.memo[slot + 1] = end;
		return end;
	}
	/** Offset of the first digit at or after `start`, or the text length. */
	nextDigit(start) {
		if (this.slot(DIGIT_FROM) <= start && start <= this.slot(DIGIT_AT)) return this.slot(DIGIT_AT);
		this.memo[DIGIT_FROM] = start;
		this.memo[DIGIT_AT] = runEnd(this.nonDigits, this.text, start);
		return this.slot(DIGIT_AT);
	}
	/** Offset after `[A-Z0-9 ]{0,40}PRIVATE KEY-----` at `start`, or -1; reads at most 52 characters. */
	labelEnd(start) {
		const text = this.text;
		const limit = Math.min(text.length, start + 52);
		let index = start;
		while (index < limit) {
			const code = text.charCodeAt(index);
			if (code > 127 || (this.classes[code] & 32) === 0) break;
			index++;
		}
		const tail = index - 11;
		return index < start + 52 && tail >= start && text.startsWith("PRIVATE KEY-----", tail) ? tail + 16 : -1;
	}
	/**
	* End of the `-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----` block at `at`: after its first complete
	* `END` line, or the end of the text; -1 for an invalid header.
	*/
	keyBlockEnd(at) {
		const header = this.labelEnd(at + 11);
		if (header < 0) return -1;
		if (this.slot(BLOCK_FROM) <= header && header <= this.slot(BLOCK_END_START)) return this.slot(BLOCK_END);
		const text = this.text;
		this.memo[BLOCK_FROM] = header;
		this.memo[BLOCK_END_START] = text.length;
		this.memo[BLOCK_END] = text.length;
		for (let line = text.indexOf("-----END ", header); line >= 0; line = text.indexOf("-----END ", line + 1)) {
			const end = this.labelEnd(line + 9);
			if (end < 0) continue;
			this.memo[BLOCK_END_START] = line;
			this.memo[BLOCK_END] = end;
			break;
		}
		return this.slot(BLOCK_END);
	}
	/** Whether `\b[a-z][a-z0-9+.-]{1,15}` ends at `at`; reads at most 17 characters back. */
	schemeBefore(at) {
		const text = this.text;
		for (let start = at - 1; start >= 0 && start >= at - 16; start--) {
			const code = text.charCodeAt(start);
			const bits = code < 128 ? this.classes[code] : 0;
			if ((bits & 64) === 0) return false;
			if ((bits & 128) !== 0 && at - start >= 2 && !this.isWordAt(start - 1)) return true;
		}
		return false;
	}
	/**
	* The password in `\b[a-z][a-z0-9+.-]{1,15}://[^\s/:@?#]{0,256}:[^\s/@?#]+@` for the `://` at
	* `at`; neither part crosses `?` or `#`, where the authority ends. Callers pass a `://` at or after
	* the query offset, or one whose user name reaches it, so the password never starts before it.
	* @returns the password end with its start in the memo, or -1.
	*/
	addressPassword(at) {
		if (!this.schemeBefore(at)) return -1;
		const text = this.text;
		const userStart = at + 3;
		const userEnd = this.memoRunEnd(this.userRun, userStart, USER_SLOT);
		if (userEnd - userStart > 256 || text.charCodeAt(userEnd) !== 58) return -1;
		const start = userEnd + 1;
		const end = this.memoRunEnd(this.passwordRun, start, PASSWORD_SLOT);
		if (end === start || text.charCodeAt(end) !== 64) return -1;
		this.memo[CANDIDATE_START] = start;
		return end;
	}
	/**
	* The address password at or after `from` whose `://` starts before `from`, as `addressPassword`
	* returns it. The walk back over the user name runs only when a `:`, a password, and `@` follow.
	*/
	addressBefore(from) {
		const text = this.text;
		if (from < 3) return -1;
		if (text.startsWith("://", from - 1)) return this.addressPassword(from - 1);
		if (text.startsWith("://", from - 2)) return this.addressPassword(from - 2);
		let index = from - 1;
		const before = text.charCodeAt(index);
		let passwordStart;
		if (before === 58) {
			passwordStart = from;
			index--;
		} else if (this.isUserCode(before)) {
			const userEnd = this.memoRunEnd(this.userRun, from, USER_SLOT);
			if (text.charCodeAt(userEnd) !== 58) return -1;
			passwordStart = userEnd + 1;
		} else return text.startsWith("://", from - 3) ? this.addressPassword(from - 3) : -1;
		const passwordEnd = this.memoRunEnd(this.passwordRun, passwordStart, PASSWORD_SLOT);
		if (passwordEnd === passwordStart || text.charCodeAt(passwordEnd) !== 64) return -1;
		const lowest = Math.max(0, passwordStart - 258);
		while (index >= lowest && this.isUserCode(text.charCodeAt(index))) index--;
		return index >= 2 && text.startsWith("://", index - 2) ? this.addressPassword(index - 2) : -1;
	}
	/** End of the prefixed credential whose literal starts at `at`, or -1. */
	prefixedEnd(literal, at) {
		if (this.isWordAt(at - 1)) return -1;
		const text = this.text;
		const start = at + this.literalLength[literal];
		const shape = this.literalShape[literal];
		const min = this.literalMin[literal];
		if (shape === 2) {
			const digit = this.nextDigit(start);
			if (digit - start > 255) return -1;
			const end = this.keyRunEnd(start);
			return end - start >= min && digit < end ? end : -1;
		}
		const slot = this.literalSlot[literal];
		const end = slot === 0 ? this.keyRunEnd(start) : this.memoRunEnd(this.literalPattern[literal], start, slot);
		const length = end - start;
		if (length < min) return -1;
		if (shape === 0) return end;
		if (shape === 3) return start + min;
		if (shape === 1) return length <= this.literalMax[literal] && !this.isWordAt(end) ? end : -1;
		if (length > this.literalMax[literal] || !text.startsWith(".eyJ", end)) return -1;
		const payloadStart = end + 4;
		const payloadEnd = this.keyRunEnd(payloadStart);
		if (payloadEnd - payloadStart < min || text.charCodeAt(payloadEnd) !== 46) return -1;
		const signatureEnd = this.keyRunEnd(payloadEnd + 1);
		return signatureEnd - (payloadEnd + 1) >= min ? signatureEnd : -1;
	}
};
// src/contract/redaction.ts
/** Shared redaction for process diagnostics and ACP activity detail. */
const scanner = new CredentialScanner();
function maskKnownFormats(text) {
	let offset = 0;
	let output = "";
	try {
		while (scanner.find(text, offset)) {
			output += text.slice(offset, scanner.start) + "<redacted>";
			offset = scanner.end;
		}
		return offset ? output + text.slice(offset) : text;
	} finally {
		scanner.find("", 0);
	}
}
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g;
const GITHUB = /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}/g;
const OPENAI = /\bsk-[A-Za-z0-9_-]{16,}/g;
const BEARER = /\bBearer[ \t]+[A-Za-z0-9._~+/=-]{8,}/gi;
const BASIC = /\bBasic[ \t]+[A-Za-z0-9+/=]{4,}/gi;
const AWS_ACCESS_KEY_ID = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;
const SLACK = /\bxox[bparsce]-[A-Za-z0-9-]{16,}\b/g;
const GOOGLE_API_KEY = /\bAIza[0-9A-Za-z_-]{35}\b/g;
const GOOGLE_CLIENT_SECRET = /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/g;
const PEM_PRIVATE_KEY = /-----BEGIN ([A-Z0-9 ]{0,40}PRIVATE KEY)-----[\s\S]*?(?:-----END \1-----|$)/g;
function maskPrivateKeyBlocks(value) {
	return value.replace(PEM_PRIVATE_KEY, "<redacted-private-key>");
}
const URL_USERINFO = /(:\/\/)[^\s\\/?#<>"`]+@/g;
const SIGNED_QUERY = /([?&](?:sig|(?:x-amz-|x-goog-)?signature)=)[^&#\s"'`<>\\]+/gi;
const KEY_NAME = /(?:api|private|access|auth|secret|session|signing|client|subscription|storage[_-]?account)[_-]?key/;
const CREDENTIAL_OPTION = new RegExp(`--(?:(?:(?:access|api|auth|bearer|refresh|session)[_-]?)?token|${KEY_NAME.source}|password|passwd|(?:client[_-]?)?secret)`);
const CREDENTIAL_FLAG = new RegExp(`^${CREDENTIAL_OPTION.source}$`, "i");
const SENSITIVE_FIELD = new RegExp(`(?:token|secret|password|passwd|authorization|${KEY_NAME.source}|cookie|credential)`, "i");
const NUMERIC_USAGE_FIELDS = /* @__PURE__ */ new Set([
	"inputtokens",
	"outputtokens",
	"totaltokens",
	"cachereadtokens",
	"cachewritetokens",
	"input_tokens",
	"output_tokens",
	"total_tokens",
	"cache_read_tokens",
	"cache_write_tokens"
]);
const USAGE_NAME = [...NUMERIC_USAGE_FIELDS].join("|");
const USAGE_ARGUMENT = new RegExp(`^(?:${USAGE_NAME})=\\d+(?:,(?:${USAGE_NAME})=\\d+)*$`, "i");
/** The audit pass also sees CLI options and groups of comma-separated counters. */
function isPublicTokenArgument(value) {
	return USAGE_ARGUMENT.test(value) || /^(?:(?:--)?(?:max-tokens|token-count)=\d+|--tokenizer=[\w.-]+)$/i.test(value);
}
const USAGE_LINE = new RegExp(String.raw`^[ \t]*(?:${USAGE_NAME})[ \t]*[:=][ \t]*\d+[ \t]*$`, "i");
const HEADER_FIELD_NAME = String.raw`(?=[\w.-]*${SENSITIVE_FIELD.source})[\w.-]+`;
const HEADER_LINE = new RegExp(String.raw`^([ \t]*${HEADER_FIELD_NAME}[ \t]*:)[^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*`, "gim");
const QUOTED_HEADER = new RegExp(String.raw`(?<!\\)(["'])(${HEADER_FIELD_NAME}[ \t]*[:=])(?:\\[^\r\n]|(?!\1)[^\\\r\n])*(\1|$)${/(?:(?![,}\]]\s*(?:["}\],]|$))[^\s"'\\|;&)<>]|\\[^\r\n]|'[^'\r\n]*(?:'|$)|"(?:[^"\\\r\n]|\\[^\r\n])*(?:"|$))*/.source}`, "gim");
const ESCAPED_HEADER = new RegExp(String.raw`(\\["'])(${HEADER_FIELD_NAME}[ \t]*:)[^\r\n]*?(\1|$)`, "gim");
const JSON_HEADER = new RegExp(String.raw`("${HEADER_FIELD_NAME}"\s*:\s*)"(?:\\[\s\S]|[^"\\])*"`, "gi");
const SENSITIVE_NAME = String.raw`(?=[\w-]*${SENSITIVE_FIELD.source})[\w-]+`;
const GROUPED_ASSIGNMENT = new RegExp(String.raw`(?<![\w-])${SENSITIVE_NAME}(["']?)\s*[:=]\s*([\[{])`, "gi");
const SHELL_VALUE_PREFIX = new RegExp(String.raw`(?:^|[\s;,"'])(?:(?:${CREDENTIAL_OPTION.source}["']?(?:[ \t]+|=))+` + String.raw`|(?!(?:${USAGE_NAME})[ \t]*=[ \t]*\d+,[\w-]+=)${SENSITIVE_NAME}[ \t]*=[ \t]*${/(?=[^\s"'\\|;&]*(?:["'\\`|;]|&&)|[^\s,]*,\S)/.source})`, "gim");
const SENSITIVE_ASSIGNMENT = new RegExp(String.raw`(?<![\w-])(${SENSITIVE_NAME})(["']?\s*[=:]\s*["']?)(<redacted>(?=&&|[;|])|[^\s"',}{\[]+)`, "gi");
function maskShellValues(text) {
	let offset = 0;
	let output = "";
	let outer = "";
	for (const match of text.matchAll(SHELL_VALUE_PREFIX)) {
		if (match.index < offset) continue;
		const start = match.index + match[0].length;
		for (let i = offset; i < start; i++) {
			const char = text[i];
			if (char === "\\") i++;
			else if (char === outer || char === "\n") outer = "";
			else if (!outer && (char === "\"" || char === "'")) outer = char;
		}
		output += text.slice(offset, start) + "<redacted>";
		let inner = "";
		for (offset = start; offset < text.length; offset++) {
			const char = text[offset];
			if (char === "\r" || char === "\n") break;
			if (char === "\\" && inner !== "'") offset++;
			else if (inner) {
				if (char === inner) inner = "";
			} else if (char === outer && offset > start || /[\s|;&]/.test(char)) break;
			else if (char === "\"" || char === "'" || char === "`") inner = char;
		}
	}
	return offset ? output + text.slice(offset) : text;
}
/** A credential value can span nested objects or lists in a log line.
* Skip the whole value, including quoted delimiters, before masking scalars.
* Keep JSON containers valid and consume the rest of an incomplete value. */
function maskGroupedAssignments(text) {
	let offset = 0;
	let output = "";
	for (const match of text.matchAll(GROUPED_ASSIGNMENT)) {
		if (match.index < offset) continue;
		if (CREDENTIAL_FLAG.test(match[0].split(/[ \t=]/, 1)[0])) continue;
		const start = match.index + match[0].length - 1;
		output += text.slice(offset, start);
		output += match[1] === "\"" ? match[2] === "[" ? "[\"<redacted>\"]" : "{\"value\":\"<redacted>\"}" : "<redacted>";
		let depth = 1;
		let quote = "";
		for (offset = start + 1; offset < text.length && depth; offset++) {
			const char = text[offset];
			if (char === "\\") offset++;
			else if (quote) {
				if (char === quote) quote = "";
			} else if (char === "\"" || char === "'") quote = char;
			else if (char === "[" || char === "{") depth++;
			else if (char === "]" || char === "}") depth--;
		}
	}
	return offset ? output + text.slice(offset) : text;
}
/** These exact structured counters are public usage metadata, not credentials. */
function isSafeNumericUsageField(key, value) {
	return NUMERIC_USAGE_FIELDS.has(key.toLowerCase()) && typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isSensitiveHeaderName(name, value) {
	if (typeof name !== "string") return false;
	const field = name.trim();
	return /^[!#$%&'*+.^_`|~a-zA-Z0-9-]+$/.test(field) && SENSITIVE_FIELD.test(field) && !isSafeNumericUsageField(field, value);
}
function isSensitiveActivityField(key, value) {
	return SENSITIVE_FIELD.test(key) && !isSafeNumericUsageField(key, value);
}
/** Track header collections during one JSON traversal. Positional arguments can include filenames like "secrets.md". */
function createSensitiveFieldMatcher() {
	const headerArrays = /* @__PURE__ */ new WeakSet();
	return (key, value, parent) => {
		const inHeaders = Array.isArray(parent) && headerArrays.has(parent);
		if (Array.isArray(value) && (inHeaders || /headers?$/i.test(key))) headerArrays.add(value);
		if (isSensitiveActivityField(key, value)) return true;
		if (Array.isArray(parent)) {
			const name = parent[Number(key) - 1];
			if (typeof name === "string" && CREDENTIAL_FLAG.test(name)) return true;
			if (Number(key) % 2 !== 1 || !isSensitiveHeaderName(name, value)) return false;
			return inHeaders || /^(?:(?:set-)?cookie|(?:proxy-)?authorization|api[_-]?key|x-[a-z0-9_-]+)$/i.test(name.trim());
		}
		if (key !== "value" || !parent || typeof parent !== "object") return false;
		return "name" in parent && isSensitiveHeaderName(parent.name, value) || "key" in parent && isSensitiveHeaderName(parent.key, value);
	};
}
function redactSecretText(value) {
	return maskKnownFormats(maskShellValues(maskGroupedAssignments(maskPrivateKeyBlocks(value).replace(URL_USERINFO, "$1<redacted>@").replace(SIGNED_QUERY, "$1<redacted>").replace(JSON_HEADER, "$1\"<redacted>\"").replace(ESCAPED_HEADER, "$1$2 <redacted>$3").replace(QUOTED_HEADER, (match, open, field, close, offset, text) => {
		if (close && USAGE_LINE.test(match.slice(1, -1))) return match;
		if (field.endsWith(":")) return open + field + " <redacted>" + close;
		if (/(?:^|\s)(?:-[a-z]*c[a-z]*|--command)\s+(?:--\s+)?$/i.test(text.slice(Math.max(0, offset - 64), offset))) return match;
		return open + field + "<redacted>" + close;
	})).replace(HEADER_LINE, (line, field) => USAGE_LINE.test(line) ? line : field + " <redacted>")).replace(JWT, "<redacted-jwt>").replace(GITHUB, "<redacted-token>").replace(OPENAI, "<redacted-token>").replace(AWS_ACCESS_KEY_ID, "<redacted-aws-key>").replace(SLACK, "<redacted-slack-token>").replace(GOOGLE_API_KEY, "<redacted-google-key>").replace(GOOGLE_CLIENT_SECRET, "<redacted-google-secret>").replace(BEARER, "Bearer <redacted>").replace(BASIC, "Basic <redacted>").replace(SENSITIVE_ASSIGNMENT, (match, key, separator, secret) => {
		if (secret === "<redacted>\\") return match;
		if (NUMERIC_USAGE_FIELDS.has(key.toLowerCase()) && /^\d+$/.test(secret)) return match;
		if (isPublicTokenArgument(match)) return match;
		if (/^"\s*:\s*$/.test(separator)) return `${key}${separator}"<redacted>"`;
		return `${key}${separator}<redacted>`;
	}));
}
export { createSensitiveFieldMatcher, isPublicTokenArgument, isSensitiveActivityField, maskPrivateKeyBlocks, redactSecretText };

//# sourceMappingURL=redaction.js.map