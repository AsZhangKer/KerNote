// 轻量 Markdown 解析（CommonMark 常用语法 + GFM 表格、任务列表、删除线）与代码高亮
// 无外部依赖，输出经转义的 HTML 字符串
(function () {
  'use strict';

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---------- 行内元素 ----------
  function inline(src) {
    const codes = [];
    let s = esc(src);
    // 行内代码先占位，避免后续规则破坏
    s = s.replace(/`([^`\n]+)`/g, function (m, c) {
      codes.push('<code>' + c + '</code>');
      return '\u0000' + (codes.length - 1) + '\u0000';
    });
    // 图片与链接
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (m, alt, url) {
      return '<img src="' + url + '" alt="' + alt + '" loading="lazy">';
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (m, text, url) {
      return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + text + '</a>';
    });
    // 裸链接
    s = s.replace(/(^|[\s(（])(https?:\/\/[^\s<)）]+)/g, function (m, pre, url) {
      return pre + '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>';
    });
    // 强调
    s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__(.+?)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/~~(.+?)~~/g, '<del>$1</del>');
    // 换行
    s = s.replace(/ {2,}\n/g, '<br>');
    s = s.replace(/\n/g, '<br>');
    // 还原行内代码
    s = s.replace(/\u0000(\d+)\u0000/g, function (m, i) { return codes[+i]; });
    return s;
  }

  // ---------- 代码高亮（33 种语言） ----------
  const LANG_LIST = ['c', 'cpp', 'csharp', 'java', 'js', 'ts', 'css', 'html', 'kotlin', 'yaml', 'toml', 'ini', 'bat', 'sh', 'obj-c', 'cmake', 'D', 'Diff', 'GCode', 'Go', 'jsp', 'json', 'log', 'lua', 'markdown', 'php', 'python', 'powershell', 'Ruby', 'Rust', 'Tex', 'Vb', 'xml'];

  const LANG_ALIAS = {
    javascript: 'js', typescript: 'ts', cs: 'csharp', 'c#': 'csharp', sharp: 'csharp',
    'obj-c': 'objc', 'objective-c': 'objc', objc: 'objc', py: 'python', bash: 'sh', shell: 'sh', zsh: 'sh',
    ps1: 'powershell', yml: 'yaml', md: 'markdown', rb: 'ruby', rs: 'rust', latex: 'tex', golang: 'go',
    patch: 'diff', 'c++': 'cpp', 'f#': 'csharp', text: 'text', plain: 'text',
  };
  function normLang(l) {
    const k = String(l || '').toLowerCase().trim();
    return LANG_ALIAS[k] || k;
  }

  function toSet(str, lower) {
    const s = new Set();
    if (!str) return s;
    String(str).split(/\s+/).forEach(function (w) {
      if (!w) return;
      s.add(lower ? w.toLowerCase() : w);
    });
    return s;
  }

  const C_KW = 'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while';
  const CPP_KW = 'alignas alignof and and_eq asm auto bitand bitor bool break case catch char char8_t char16_t char32_t class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept not not_eq nullptr operator or or_eq private protected public register reinterpret_cast requires return short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while xor xor_eq';

  const LANG_CFG = {
    c: { line: ['//'], block: [['/*', '*/']], quotes: '"\'', kw: C_KW + ' _Bool _Complex', ty: 'size_t ssize_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t intptr_t uintptr_t FILE bool', lit: 'NULL true false' },
    cpp: { line: ['//'], block: [['/*', '*/']], quotes: '"\'', kw: CPP_KW, ty: 'size_t string wstring vector map set unordered_map shared_ptr unique_ptr int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t' },
    csharp: { line: ['//'], block: [['/*', '*/']], quotes: '"\'', kw: 'abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while async await var record init get set nameof partial yield dynamic', ty: 'List Dictionary IEnumerable Task Guid DateTime String Int32 Boolean' },
    java: { line: ['//'], block: [['/*', '*/']], quotes: '"\'', kw: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while var record sealed permits yield true false null', ty: 'String Integer Long Double Float Boolean Object List Map Set ArrayList HashMap' },
    js: { line: ['//'], block: [['/*', '*/']], quotes: '"\'`', kw: 'var let const function return if else for while do switch case break continue new delete typeof instanceof in of class extends super this import export from default async await try catch finally throw yield void static get set with debugger true false null undefined', ty: 'Array Object String Number Boolean Promise Map Set WeakMap WeakSet Date RegExp Error JSON Math Symbol BigInt console window document' },
    ts: { line: ['//'], block: [['/*', '*/']], quotes: '"\'`', kw: 'var let const function return if else for while do switch case break continue new delete typeof instanceof in of class extends super this import export from default async await try catch finally throw yield void static get set with debugger true false null undefined interface type enum implements namespace declare readonly abstract public private protected as is keyof infer never unknown any string number boolean symbol bigint object', ty: 'Array Object String Number Boolean Promise Map Set Date RegExp Error JSON Math Record Partial Pick Omit' },
    kotlin: { line: ['//'], block: [['/*', '*/']], quotes: '"\'', kw: 'as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while by catch constructor delegate dynamic field file finally get import init param property receiver set setparam where actual abstract annotation companion const crossinline data enum expect external final infix inline inner internal lateinit noinline open operator out override private protected public reified sealed suspend tailrec vararg', ty: 'String Int Long Double Float Boolean List Map Set MutableList Array Any Unit Nothing' },
    bat: { line: ['::'], quotes: '"', kw: 'if else goto echo set setlocal endlocal for in do call exit not exist defined errorlevel start cd chdir dir copy xcopy move del erase md mkdir rd rmdir type pause rem shift pushd popd title color cls timeout choice findstr find tasklist taskkill sc net reg enabledelayedexpansion', ci: true, vars: '%' },
    sh: { line: ['#'], quotes: '"\'`', kw: 'if then else elif fi for while until do done case esac function return exit local export readonly declare unset shift break continue source alias echo cd pwd read printf test true false in select time', vars: '$' },
    objc: { line: ['//'], block: [['/*', '*/']], quotes: '"\'', kw: C_KW + ' @interface @implementation @end @protocol @property @synthesize @dynamic @class @selector @encode @try @catch @finally @throw @autoreleasepool @synchronized @optional @required @public @private @protected @package @import self super nil YES NO id BOOL', ty: 'NSObject NSString NSArray NSDictionary NSInteger CGFloat NSUInteger' },
    cmake: { line: ['#'], quotes: '"', kw: 'if else elseif endif foreach endforeach while endwhile function endfunction macro endmacro set unset option message project cmake_minimum_required add_executable add_library add_subdirectory include find_package find_library find_program target_link_libraries target_include_directories target_compile_options target_compile_definitions install list string file math configure_file get_filename_component enable_testing add_test return break continue AND OR NOT EXISTS DEFINED STREQUAL EQUAL LESS GREATER VERSION PUBLIC PRIVATE INTERFACE', ci: true, call: true, braceVar: true },
    d: { line: ['//'], block: [['/*', '*/'], ['/+', '+/']], quotes: '"\'`', kw: 'abstract alias align asm assert auto body bool break byte case cast catch cdouble cent cfloat char class const continue creal dchar debug default delegate delete deprecated do double else enum export extern false final finally float for foreach foreach_reverse function goto idouble if ifloat immutable import in inout int interface invariant ireal is lazy long macro mixin module new nothrow null out override package pragma private protected public pure real ref return scope shared short static struct super switch synchronized template this throw true try typeid typeof ubyte ucent uint ulong union unittest ushort version void volatile wchar while with __gshared __traits', ty: 'string wstring dstring size_t ptrdiff_t' },
    go: { line: ['//'], block: [['/*', '*/']], quotes: '"\'`', kw: 'break default func interface select case defer go map struct chan else goto package switch const fallthrough if range type continue for import return var true false nil iota', ty: 'string int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr byte rune float32 float64 complex64 complex128 bool error any' },
    json: { line: [], block: [], quotes: '"', lit: 'true false null' },
    lua: { line: ['--'], block: [['--[[', ']]']], quotes: '"\'', kw: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while' },
    php: { line: ['//', '#'], block: [['/*', '*/']], quotes: '"\'', kw: 'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield true false null', ty: 'int float string bool array object mixed void callable iterable', vars: '$' },
    python: { line: ['#'], quotes: '"\'', triple: true, kw: 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case', ty: 'int float str bool list dict set tuple bytes object type Exception ValueError TypeError KeyError IndexError' },
    powershell: { line: ['#'], block: [['<#', '#>']], quotes: '"\'', kw: 'begin break catch class continue data define do dynamicparam else elseif end enum exit filter finally for foreach from function hidden if in param process return static switch throw trap try until using var while workflow true false null', ty: 'string int bool array hashtable psobject [string]', vars: '$' },
    ruby: { line: ['#'], block: [['=begin', '=end']], quotes: '"\'', kw: 'BEGIN END alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_accessor attr_reader attr_writer puts print', ty: 'String Integer Float Array Hash Symbol' },
    rust: { line: ['//'], block: [['/*', '*/']], quotes: '"\'', kw: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while', ty: 'String Vec Option Result Box Rc Arc HashMap HashSet BTreeMap i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str' },
    tex: { line: ['%'], quotes: '', backslash: true, kw: 'documentclass usepackage begin end section subsection subsubsection paragraph textbf textit emph mathbf label ref cite item includegraphics caption newcommand renewcommand def input include frac sqrt sum int left right text color' },
    vb: { line: ["'"], quotes: '"', ci: true, kw: 'addhandler addressof alias and andalso as boolean byref byte byval call case catch cbool cbyte cchar cdate cdbl cdec char cint class clng cobj const continue csbyte cshort csng cstr ctype cuint culng cushort date decimal declare default delegate dim directcast do double each else elseif end enum erase error event exit false finally for friend function get gettype global gosub goto handles if implements imports in inherits integer interface is isnot let lib like long loop me mod module mustinherit mustoverride mybase myclass namespace narrowing new next not nothing notinheritable notoverridable object of on operator option optional or orelse out overloads overridable overrides paramarray partial private property protected public raiseevent redim rem removehandler resume return sbyte select set shadows shared short single static step stop string structure sub synclock then throw to true try trycast typeof uinteger ulong ushort using variant wend while widening with withevents writeonly xor', lit: 'true false nothing null' },
  };

  function highlightCode(code, lang) {
    const key = normLang(lang);
    const src = String(code == null ? '' : code);
    if (key === 'markdown') return highlightMdSource(src);
    if (key === 'diff') return hlDiff(src);
    if (key === 'log') return hlLog(src);
    if (key === 'gcode') return hlGcode(src);
    if (key === 'html' || key === 'xml' || key === 'jsp') return hlMarkup(src, key);
    if (key === 'css') return hlCss(src);
    if (key === 'yaml' || key === 'toml' || key === 'ini') return hlConfig(src, key);
    if (!LANG_CFG[key]) return esc(src);
    return hlGeneric(src, key);
  }

  function hlGeneric(src, key) {
    const cfg = LANG_CFG[key];
    const ci = !!cfg.ci;
    const kw = toSet(ci ? String(cfg.kw || '').toLowerCase() : cfg.kw, false);
    const ty = toSet(ci ? String(cfg.ty || '').toLowerCase() : cfg.ty, false);
    const lit = toSet(ci ? String(cfg.lit || '').toLowerCase() : cfg.lit, false);
    const lineTokens = cfg.line || [];
    const blocks = cfg.block || [];
    const quotes = cfg.quotes == null ? '"\'`' : cfg.quotes;
    let out = '';
    let i = 0;
    const n = src.length;
    while (i < n) {
      const ch = src[i];
      let hit = false;
      // 块注释
      for (let b = 0; b < blocks.length; b++) {
        const o = blocks[b][0], c = blocks[b][1];
        if (src.startsWith(o, i)) {
          const e = src.indexOf(c, i + o.length);
          const stop = e === -1 ? n : e + c.length;
          out += '<span class="tk-com">' + esc(src.slice(i, stop)) + '</span>';
          i = stop; hit = true; break;
        }
      }
      if (hit) continue;
      // 行注释
      for (let t = 0; t < lineTokens.length; t++) {
        const tok = lineTokens[t];
        if (src.startsWith(tok, i)) {
          if (tok === '#' && i > 0 && !/[\s;]/.test(src[i - 1])) continue;
          if (tok === '--' && i > 0 && !/[\s;(]/.test(src[i - 1])) continue;
          if (tok === '//' && i > 0 && src[i - 1] === ':') continue;
          let e = src.indexOf('\n', i);
          if (e === -1) e = n;
          out += '<span class="tk-com">' + esc(src.slice(i, e)) + '</span>';
          i = e; hit = true; break;
        }
      }
      if (hit) continue;
      // 三引号字符串
      if (cfg.triple && (ch === '"' || ch === "'") && src.substr(i, 3) === ch + ch + ch) {
        const close = ch + ch + ch;
        const e = src.indexOf(close, i + 3);
        const stop = e === -1 ? n : e + 3;
        out += '<span class="tk-str">' + esc(src.slice(i, stop)) + '</span>';
        i = stop; continue;
      }
      // 普通字符串
      if (quotes.indexOf(ch) !== -1) {
        let j = i + 1;
        while (j < n) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === ch) break;
          if (src[j] === '\n' && ch !== '`') break;
          j++;
        }
        const stop = j < n && src[j] === ch ? j + 1 : j;
        out += '<span class="tk-str">' + esc(src.slice(i, stop)) + '</span>';
        i = Math.max(stop, i + 1); continue;
      }
      // TeX 命令
      if (cfg.backslash && ch === '\\') {
        const m = /^\\[A-Za-z@]+\*?/.exec(src.slice(i));
        if (m) { out += '<span class="tk-kw">' + esc(m[0]) + '</span>'; i += m[0].length; continue; }
      }
      // CMake 变量 ${VAR}
      if (cfg.braceVar && ch === '$' && src[i + 1] === '{') {
        const e = src.indexOf('}', i + 2);
        const stop = e === -1 ? n : e + 1;
        out += '<span class="tk-var">' + esc(src.slice(i, stop)) + '</span>';
        i = stop; continue;
      }
      // 变量：$name 或 %name%
      if (cfg.vars === '%' && ch === '%') {
        const m = /^%[\w~]+%/.exec(src.slice(i));
        if (m) { out += '<span class="tk-var">' + esc(m[0]) + '</span>'; i += m[0].length; continue; }
      }
      if (cfg.vars === '$' && ch === '$') {
        const m = /^\$[\w:]+/.exec(src.slice(i));
        if (m && m[0].length > 1) { out += '<span class="tk-var">' + esc(m[0]) + '</span>'; i += m[0].length; continue; }
      }
      // 数字
      if (/[0-9]/.test(ch) && (i === 0 || !/[\w$]/.test(src[i - 1]))) {
        const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)[fFlLuU]*/.exec(src.slice(i));
        if (m && m[0]) { out += '<span class="tk-num">' + esc(m[0]) + '</span>'; i += m[0].length; continue; }
      }
      // 标识符与关键字
      if (/[A-Za-z_@]/.test(ch)) {
        if (ch === '@') {
          const m = /^@[A-Za-z_]\w*/.exec(src.slice(i));
          if (m) {
            const w = m[0];
            if (kw.has(w)) out += '<span class="tk-kw">' + esc(w) + '</span>';
            else out += esc(w);
            i += w.length; continue;
          }
        }
        let j = i + 1;
        while (j < n && /[\w$]/.test(src[j])) j++;
        const word = src.slice(i, j);
        const probe = ci ? word.toLowerCase() : word;
        if (kw.has(probe)) out += '<span class="tk-kw">' + esc(word) + '</span>';
        else if (ty.has(probe)) out += '<span class="tk-type">' + esc(word) + '</span>';
        else if (lit.has(probe)) out += '<span class="tk-lit">' + esc(word) + '</span>';
        else if (cfg.call && /^\s*\(/.test(src.slice(j))) out += '<span class="tk-kw">' + esc(word) + '</span>';
        else out += esc(word);
        i = j; continue;
      }
      out += esc(ch);
      i++;
    }
    return out;
  }

  // HTML / XML / JSP 标签高亮
  function hlTag(tag) {
    if (!/^<\/?[A-Za-z]/.test(tag)) return '<span class="tk-tag">' + esc(tag) + '</span>';
    const m = /^<\/?[A-Za-z][\w:.-]*/.exec(tag);
    let out = '<span class="tk-tag">' + esc(m[0]) + '</span>';
    let i = m[0].length;
    const n = tag.length;
    while (i < n) {
      const rest = tag.slice(i);
      const sp = /^\s+/.exec(rest);
      if (sp) { out += sp[0]; i += sp[0].length; continue; }
      if (tag.startsWith('/>', i)) { out += '<span class="tk-tag">/&gt;</span>'; i += 2; continue; }
      if (tag[i] === '>') { out += '<span class="tk-tag">&gt;</span>'; i++; continue; }
      if (tag[i] === '=') { out += '='; i++; continue; }
      const str = /^("[^"]*"|'[^']*')/.exec(rest);
      if (str) { out += '<span class="tk-str">' + esc(str[0]) + '</span>'; i += str[0].length; continue; }
      const attr = /^[^\s=/>]+/.exec(rest);
      if (attr) { out += '<span class="tk-attr">' + esc(attr[0]) + '</span>'; i += attr[0].length; continue; }
      out += esc(tag[i]); i++;
    }
    return out;
  }

  function hlMarkup(src, lang) {
    let out = '';
    let i = 0;
    const n = src.length;
    while (i < n) {
      if (src.startsWith('<!--', i)) {
        let e = src.indexOf('-->', i + 4);
        e = e === -1 ? n : e + 3;
        out += '<span class="tk-com">' + esc(src.slice(i, e)) + '</span>';
        i = e; continue;
      }
      if (lang === 'jsp' && src.startsWith('<%', i)) {
        const e = src.indexOf('%>', i + 2);
        const innerEnd = e === -1 ? n : e;
        out += '<span class="tk-tag">&lt;%</span>' + hlGeneric(src.slice(i + 2, innerEnd), 'js');
        if (e !== -1) { out += '<span class="tk-tag">%&gt;</span>'; i = e + 2; } else i = n;
        continue;
      }
      if (src[i] === '<' && /[<\/!A-Za-z]/.test(src[i + 1] || '')) {
        let j = i;
        let inStr = '';
        while (j < n) {
          const c = src[j];
          if (inStr) { if (c === inStr) inStr = ''; }
          else if (c === '"' || c === "'") inStr = c;
          else if (c === '>') break;
          j++;
        }
        const end = Math.min(j + 1, n);
        out += hlTag(src.slice(i, end));
        i = end; continue;
      }
      let j = src.indexOf('<', i);
      if (j === -1) j = n;
      out += esc(src.slice(i, j));
      i = j;
    }
    return out;
  }

  // CSS
  function hlCss(src) {
    let out = '';
    let i = 0;
    const n = src.length;
    while (i < n) {
      if (src.startsWith('/*', i)) {
        const e = src.indexOf('*/', i + 2);
        const stop = e === -1 ? n : e + 2;
        out += '<span class="tk-com">' + esc(src.slice(i, stop)) + '</span>';
        i = stop; continue;
      }
      const ch = src[i];
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < n && src[j] !== ch && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
        const stop = j < n && src[j] === ch ? j + 1 : j;
        out += '<span class="tk-str">' + esc(src.slice(i, stop)) + '</span>';
        i = stop; continue;
      }
      if (ch === '@') {
        const m = /^@[\w-]+/.exec(src.slice(i));
        if (m) { out += '<span class="tk-kw">' + esc(m[0]) + '</span>'; i += m[0].length; continue; }
      }
      if (ch === '#') {
        const m = /^#[0-9a-fA-F]{3,8}\b/.exec(src.slice(i));
        if (m) { out += '<span class="tk-num">' + esc(m[0]) + '</span>'; i += m[0].length; continue; }
      }
      if (/[0-9]/.test(ch)) {
        const m = /^\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|vmin|vmax|s|ms|deg|rad|pt|pc|fr|ch|ex)?/.exec(src.slice(i));
        out += '<span class="tk-num">' + esc(m[0]) + '</span>';
        i += m[0].length; continue;
      }
      if (/[A-Za-z_-]/.test(ch)) {
        const m = /^-?[A-Za-z_][\w-]*/.exec(src.slice(i));
        if (!m) { out += esc(ch); i++; continue; }
        let k = i + m[0].length;
        while (k < n && (src[k] === ' ' || src[k] === '\t')) k++;
        if (src[k] === ':') out += '<span class="tk-attr">' + esc(m[0]) + '</span>';
        else out += esc(m[0]);
        i += m[0].length; continue;
      }
      out += esc(ch); i++;
    }
    return out;
  }

  // YAML / TOML / INI
  function findCommentIdx(s) {
    let q = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === q) q = ''; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return i;
    }
    return -1;
  }

  function hlSimple(text) {
    const holds = [];
    let s = esc(text);
    s = s.replace(/&quot;[^&]*?&quot;|'[^']*?'/g, function (m) {
      holds.push('<span class="tk-str">' + m + '</span>');
      return '\u0000' + (holds.length - 1) + '\u0000';
    });
    s = s.replace(/(^|[\s,:=])(-?\b\d+(?:\.\d+)?\b)/g, '$1<span class="tk-num">$2</span>');
    s = s.replace(/\b(true|false|null|yes|no|on|off|~)\b/gi, function (m) { return '<span class="tk-lit">' + m + '</span>'; });
    s = s.replace(/\u0000(\d+)\u0000/g, function (m, i) { return holds[+i]; });
    return s;
  }

  function hlConfig(src, kind) {
    return src.split('\n').map(function (line) {
      const trimmed = line.trim();
      if (!trimmed) return '';
      const isComment = kind === 'ini' ? (trimmed.startsWith(';') || trimmed.startsWith('#')) : trimmed.startsWith('#');
      if (isComment) return '<span class="tk-com">' + esc(line) + '</span>';
      if ((kind === 'toml' || kind === 'ini') && /^\s*\[.*\]\s*$/.test(line)) {
        return '<span class="tk-kw">' + esc(line) + '</span>';
      }
      let head = '', key = '', sep = '', val = '', hasKey = false;
      if (kind === 'yaml') {
        const m = /^(\s*(?:-\s+)?)([^:#\s][^:]*?)(\s*:)([\s\S]*)$/.exec(line);
        if (m) { head = m[1]; key = m[2]; sep = m[3]; val = m[4]; hasKey = true; }
      } else {
        const m = /^(\s*)([^=#;]+?)(\s*=\s*)([\s\S]*)$/.exec(line);
        if (m) { head = m[1]; key = m[2]; sep = m[3]; val = m[4]; hasKey = true; }
      }
      if (!hasKey) return hlSimple(line);
      let com = '';
      let v = val;
      if (kind !== 'ini') {
        const ci = findCommentIdx(v);
        if (ci !== -1) { com = '<span class="tk-com">' + esc(v.slice(ci)) + '</span>'; v = v.slice(0, ci); }
      }
      return esc(head) + '<span class="tk-attr">' + esc(key) + '</span>' + esc(sep) + hlSimple(v) + com;
    }).join('\n');
  }

  // 行级高亮：Diff / Log / GCode
  function hlDiff(src) {
    return src.split('\n').map(function (line) {
      if (/^(\+\+\+|---)/.test(line)) return '<span class="tk-head">' + esc(line) + '</span>';
      if (/^@@/.test(line)) return '<span class="tk-hunk">' + esc(line) + '</span>';
      if (line.startsWith('+')) return '<span class="tk-add">' + esc(line) + '</span>';
      if (line.startsWith('-')) return '<span class="tk-del">' + esc(line) + '</span>';
      if (/^(diff |Index: |===)/.test(line)) return '<span class="tk-kw">' + esc(line) + '</span>';
      return esc(line);
    }).join('\n');
  }

  function hlLog(src) {
    return src.split('\n').map(function (line) {
      let s = esc(line);
      s = s.replace(/\b(ERROR|FATAL|CRITICAL|SEVERE|Exception|Traceback|Error)\b/g, '<span class="tk-del">$1</span>');
      s = s.replace(/\b(WARN|WARNING|Warn)\b/g, '<span class="tk-warn">$1</span>');
      s = s.replace(/\b(INFO|DEBUG|TRACE|VERBOSE)\b/g, '<span class="tk-kw">$1</span>');
      s = s.replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, '<span class="tk-com">$&</span>');
      return s;
    }).join('\n');
  }

  function hlGcode(src) {
    return src.split('\n').map(function (line) {
      let s = esc(line);
      const ci = s.indexOf(';');
      let code = s, com = '';
      if (ci !== -1) { code = s.slice(0, ci); com = '<span class="tk-com">' + s.slice(ci) + '</span>'; }
      code = code.replace(/\b([GMT])(\d+(?:\.\d+)?)/g, '<span class="tk-kw">$1$2</span>');
      code = code.replace(/\b([XYZIJKRSF])(-?\d+(?:\.\d+)?)/g, '<span class="tk-num">$1$2</span>');
      return code + com;
    }).join('\n');
  }

  // ---------- 表格 ----------
  function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map(function (c) { return c.trim(); });
  }

  function isTableSep(line) {
    return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
  }

  function parseTable(lines, i) {
    const header = splitRow(lines[i]);
    const seps = splitRow(lines[i + 1]);
    const aligns = seps.map(function (c) {
      const left = c.startsWith(':');
      const right = c.endsWith(':');
      if (left && right) return 'center';
      if (right) return 'right';
      if (left) return 'left';
      return '';
    });
    let html = '<table>';
    html += '<thead><tr>';
    header.forEach(function (c, k) {
      const a = aligns[k] ? ' style="text-align:' + aligns[k] + '"' : '';
      html += '<th' + a + '>' + inline(c) + '</th>';
    });
    html += '</tr></thead><tbody>';
    i += 2;
    while (i < lines.length && lines[i].trim() && /\|/.test(lines[i])) {
      const cells = splitRow(lines[i]);
      html += '<tr>';
      for (let k = 0; k < header.length; k++) {
        const a = aligns[k] ? ' style="text-align:' + aligns[k] + '"' : '';
        html += '<td' + a + '>' + inline(cells[k] || '') + '</td>';
      }
      html += '</tr>';
      i++;
    }
    html += '</tbody></table>';
    return { html: html, next: i };
  }

  // ---------- 块级解析 ----------
  function parseBlocks(lines) {
    const out = [];
    let i = 0;
    const listRe = /^ {0,3}([-*+]|\d+[.)])\s+(.*)$/;
    // 安全阀：任何异常输入都不允许把渲染卡死
    let guard = 0;
    const maxSteps = lines.length * 8 + 500;
    while (i < lines.length) {
      if (++guard > maxSteps) break;
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      // 围栏代码块
      let m = /^ {0,3}```\s*([\w+#.-]*)\s*$/.exec(line);
      if (m) {
        const lang = m[1];
        const buf = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        out.push('<pre class="md-code" data-lang="' + esc(lang) + '"><code>' + highlightCode(buf.join('\n'), lang) + '</code></pre>');
        continue;
      }

      // 标题
      m = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (m) {
        const lv = m[1].length;
        out.push('<h' + lv + '>' + inline(m[2]) + '</h' + lv + '>');
        i++;
        continue;
      }

      // 分隔线
      if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }

      // 引用
      if (/^\s{0,3}>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
          buf.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + parseBlocks(buf) + '</blockquote>');
        continue;
      }

      // 表格
      if (/\|/.test(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const r = parseTable(lines, i);
        out.push(r.html);
        i = r.next;
        continue;
      }

      // 列表
      if (listRe.test(line)) {
        const ordered = /^\s{0,3}\d+[.)]\s+/.test(line);
        let html = ordered ? '<ol>' : '<ul>';
        while (i < lines.length) {
          const lm = listRe.exec(lines[i]);
          if (!lm) break;
          const itemOrdered = /^\d/.test(lm[1]);
          if (itemOrdered !== ordered) break;
          let content = lm[2];
          const hasTask = /^\[[ xX]\]\s+/.test(content);
          if (hasTask) {
            const checked = /^\[[xX]\]/.test(content);
            content = content.replace(/^\[[ xX]\]\s+/, '');
            html += '<li class="task"><input type="checkbox" disabled' + (checked ? ' checked' : '') + '><span>' + inline(content) + '</span></li>';
          } else {
            html += '<li>' + inline(content) + '</li>';
          }
          i++;
        }
        html += ordered ? '</ol>' : '</ul>';
        out.push(html);
        continue;
      }

      // 段落
      const buf = [];
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) break;
        if (/^ {0,3}(```|#{1,6}\s|>|([-*+]|\d+[.)])\s)/.test(cur)) break;
        if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(cur)) break;
        if (/\|/.test(cur) && i + 1 < lines.length && isTableSep(lines[i + 1])) break;
        buf.push(cur);
        i++;
      }
      if (buf.length) {
        out.push('<p>' + inline(buf.join('\n')) + '</p>');
      } else {
        // 段落在第一行就中断（比如以 ``` 开头但不是合法围栏的行）：按普通段落吃掉这一行，
        // 否则 i 不前进会死循环
        out.push('<p>' + inline(line) + '</p>');
        i++;
      }
    }
    return out.join('\n');
  }

  function render(md) {
    const src = String(md || '').replace(/\r\n?/g, '\n');
    return parseBlocks(src.split('\n'));
  }

  // ---------- Markdown 源码高亮（行级 + 简单行内） ----------
  function highlightMdSource(src) {
    const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    let inFence = false;
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        out.push('<span class="tk-fence">' + esc(line) + '</span>');
        continue;
      }
      if (inFence) {
        out.push('<span class="tk-code">' + esc(line) + '</span>');
        continue;
      }
      const hm = /^( {0,3})(#{1,6}\s+)(.*)$/.exec(line);
      if (hm) {
        out.push(esc(hm[1]) + '<span class="tk-head">' + esc(hm[2]) + inlineLight(hm[3]) + '</span>');
        continue;
      }
      if (/^\s{0,3}>/.test(line)) {
        out.push('<span class="tk-quote">' + inlineLight(line) + '</span>');
        continue;
      }
      if (/^\s{0,3}([-*+]|\d+[.)])\s/.test(line)) {
        const lm = /^(\s{0,3})([-*+]|\d+[.)])(\s+)(.*)$/.exec(line);
        if (lm) {
          out.push(esc(lm[1]) + '<span class="tk-marker">' + esc(lm[2]) + '</span>' + esc(lm[3]) + inlineLight(lm[4]));
          continue;
        }
      }
      out.push(inlineLight(line));
    }
    return out.join('\n');
  }

  function inlineLight(s) {
    let t = esc(s);
    const codes = [];
    // 行内代码只占位，不做任何格式化样式（编辑时保持原样文本，反引号也原样保留）
    t = t.replace(/`([^`]+)`/g, function (m) {
      codes.push(m);
      return '\u0000' + (codes.length - 1) + '\u0000';
    });
    t = t.replace(/(\*\*|__)(.+?)\1/g, '<span class="tk-bold">$1$2$1</span>');
    t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<span class="tk-link">[$1]($2)</span>');
    t = t.replace(/\u0000(\d+)\u0000/g, function (m, i) { return codes[+i]; });
    return t;
  }

  window.MD = {
    render: render,
    highlightCode: highlightCode,
    highlightMdSource: highlightMdSource,
    inline: inline,
    LANGS: LANG_LIST,
    normLang: normLang,
  };
})();
