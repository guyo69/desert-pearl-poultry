// A small styled .xlsx writer for the owner's workbooks: formulas with their
// values already worked out (so phone previewers show figures too), a few
// fixed cell styles, merged title rows, frozen panes and column widths.
// Built on fflate's zip; loaded only when someone downloads a workbook.
import { strToU8, zipSync } from 'fflate';

/** Cell styles. The order matches CELL_XFS below. */
export const S = {
  plain: 0, title: 1, note: 2, head: 3, group: 4, date: 5, inTrays: 6, inMoney: 7, autoTrays: 8, autoMoney: 9, autoText: 10,
  totTrays: 11, totMoney: 12, text: 13, totLabel: 14, int: 15, totInt: 16, sect: 17,
} as const;
/** The farm's own report style (1 Dec 2026): navy headings, light grid, totals on pale blue with a double rule, as in the client's workbook. */
export const R = {
  title: 18, sub: 19, sect: 20, head: 21, text: 22, note: 23, n2: 24, n00: 25, n0: 26, pct: 27, totText: 28, tot2: 29, tot00: 30, tot0: 31, totPct: 32,
} as const;
export type Style = (typeof S)[keyof typeof S] | (typeof R)[keyof typeof R];
export type Val = string | number | null;
export interface Cell { v?: Val; f?: string; s?: Style }
export interface Sheet {
  name: string;
  rows: (Cell | null)[][];
  widths: number[];
  merges?: string[];
  /** first row and column that scroll (e.g. 'B6') */
  freeze?: string;
  /** row heights in points, by 1-based row number */
  heights?: Record<number, number>;
  /** column charts drawn from ranges of this workbook (30 Nov 2026) */
  charts?: Chart[];
}
/** A column chart: clustered (side by side) or stacked, like Excel's own. Ranges are on this sheet; values are cached for previewers. */
export interface Chart {
  kind: 'clustered' | 'stacked';
  title: string; catTitle: string; valTitle: string;
  /** categories: 0-based column and rows of the labels on this sheet, with the labels */
  cats: { col: number; rows: [number, number]; labels: string[] };
  /** each series: its name cell (0-based row and column), its value column, and the values */
  series: { nameAt: [number, number]; name: string; col: number; values: number[] }[];
  /** top-left cell (0-based row and column) and size in centimetres */
  at: [number, number]; size: [number, number];
}

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const col = (i: number) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
/** Excel serial day of an ISO date (1900 date system). */
export const serial = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5 + 25569;
/** Sheet names: at most 31 characters, none of []:*?/\ , unique. */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    const base = (n.replace(/[[\]:*?/\\']/g, ' ').replace(/\s+/g, ' ').trim() || 'Sheet').slice(0, 31);
    let name = base;
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base.slice(0, 31 - String(k).length - 1)} ${k}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** The farm tabs' "up to two decimals" styles showed a whole number as "12." in Excel and Google Sheets (16 Dec 2026, v1.5.0):
 *  a whole number takes the whole-number style, anything else exactly two decimals. */
function styleFor(c: Cell): Style | undefined {
  if ((c.s === R.n2 || c.s === R.tot2) && typeof c.v === 'number' && Number.isFinite(c.v)) {
    const whole = Math.abs(c.v - Math.round(c.v)) < 1e-9;
    return c.s === R.n2 ? (whole ? R.n0 : R.n00) : (whole ? R.tot0 : R.tot00);
  }
  return c.s;
}
function cellXml(ref: string, c: Cell | null): string {
  if (!c) return '';
  const st = styleFor(c), s = st ? ` s="${st}"` : '';
  const f = c.f ? `<f>${esc(c.f)}</f>` : '';
  const v = c.v;
  if (v === null || v === undefined || v === '') {
    if (c.f) return `<c r="${ref}"${s} t="str">${f}<v></v></c>`;
    return c.s ? `<c r="${ref}"${s}/>` : '';
  }
  if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"${s}>${f}<v>${v}</v></c>` : `<c r="${ref}"${s}/>`;
  if (c.f) return `<c r="${ref}"${s} t="str">${f}<v>${esc(v)}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

function sheetXml(sh: Sheet): string {
  const fr = sh.freeze?.match(/^([A-Z]+)(\d+)$/);
  let pane = '';
  if (fr) {
    const xs = fr[1].split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1, ys = +fr[2] - 1;
    pane = `<pane${xs ? ` xSplit="${xs}"` : ''}${ys ? ` ySplit="${ys}"` : ''} topLeftCell="${sh.freeze}" activePane="${xs && ys ? 'bottomRight' : ys ? 'bottomLeft' : 'topRight'}" state="frozen"/>`;
  }
  const rows = sh.rows.map((r, i) => `<row r="${i + 1}"${sh.heights?.[i + 1] ? ` ht="${sh.heights[i + 1]}" customHeight="1"` : ''}>${r.map((c, j) => cellXml(`${col(j)}${i + 1}`, c)).join('')}</row>`).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${rows}</sheetData>` +
    (sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '') +
    '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
    '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
    (sh.charts?.length ? '<drawing r:id="rId1"/>' : '') + '</worksheet>';
}

const C_NS = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const rich = (t: string, size?: number) => `<c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr${size ? ` sz="${size}" b="1"` : ''}/></a:pPr><a:r><a:t>${esc(t)}</a:t></a:r></a:p></c:rich></c:tx>`;
const absRef = (sheet: string, c: number, r0: number, r1: number) => `'${sheet.replace(/'/g, "''")}'!$${col(c)}$${r0 + 1}:$${col(c)}$${r1 + 1}`;
/** One column chart as DrawingML (the parts Excel writes for Insert, Column). */
/** Excel's own default series colours, the ones the farm's workbook shows */
const PALETTE = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'];

export function chartXml(sheet: string, ch: Chart): string {
  const n = ch.cats.labels.length;
  const cat = `<c:cat><c:strRef><c:f>${esc(absRef(sheet, ch.cats.col, ch.cats.rows[0], ch.cats.rows[1]))}</c:f><c:strCache><c:ptCount val="${n}"/>` +
    ch.cats.labels.map((l, i) => `<c:pt idx="${i}"><c:v>${esc(l)}</c:v></c:pt>`).join('') + '</c:strCache></c:strRef></c:cat>';
  const ser = ch.series.map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>` +
    `<c:tx><c:strRef><c:f>${esc(`'${sheet.replace(/'/g, "''")}'!$${col(s.nameAt[1])}$${s.nameAt[0] + 1}`)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
    `<c:spPr><a:solidFill><a:srgbClr val="${PALETTE[i % PALETTE.length]}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>${cat}<c:val><c:numRef><c:f>${esc(absRef(sheet, s.col, ch.cats.rows[0], ch.cats.rows[1]))}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${n}"/>` +
    s.values.map((v, k) => `<c:pt idx="${k}"><c:v>${Number.isFinite(v) ? v : 0}</c:v></c:pt>`).join('') + '</c:numCache></c:numRef></c:val></c:ser>').join('');
  const ax = (id: number, cross: number, kind: 'cat' | 'val', title: string) =>
    `<c:${kind}Ax><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${kind === 'cat' ? 'b' : 'l'}"/>` +
    (kind === 'val' ? '<c:majorGridlines/>' : '') + `<c:title>${rich(title)}<c:overlay val="0"/></c:title>` +
    (kind === 'val' ? '<c:numFmt formatCode="#,##0" sourceLinked="0"/>' : '') +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${cross}"/><c:crosses val="autoZero"/>` +
    (kind === 'cat' ? '<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>' : `<c:crossBetween val="between"/></c:valAx>`);
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<c:chartSpace ${C_NS}><c:roundedCorners val="0"/><c:chart><c:title>${rich(ch.title, 1400)}<c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>` +
    `<c:barChart><c:barDir val="col"/><c:grouping val="${ch.kind}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="150"/>${ch.kind === 'stacked' ? '<c:overlap val="100"/>' : ''}` +
    '<c:axId val="10"/><c:axId val="100"/></c:barChart>' + ax(10, 100, 'cat', ch.catTitle) + ax(100, 10, 'val', ch.valTitle) +
    '</c:plotArea><c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>';
}
const EMU_CM = 360000;
function drawingXml(charts: Chart[], first: number): string {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    charts.map((ch, i) => `<xdr:oneCellAnchor><xdr:from><xdr:col>${ch.at[1]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.at[0]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
      `<xdr:ext cx="${Math.round(ch.size[0] * EMU_CM)}" cy="${Math.round(ch.size[1] * EMU_CM)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${first + i + 1}" name="Chart ${first + i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
      '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
      `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`).join('') +
    '</xdr:wsDr>';
}

// Colours from the client's Daily Outlet Report template:
// dark blue titles, light blue labels, yellow for filled-in figures, grey for sums the sheet works out.
const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="5"><numFmt numFmtId="164" formatCode="ddd d mmm"/><numFmt numFmtId="165" formatCode="#,##0.00"/><numFmt numFmtId="166" formatCode="#,##0"/>' +
  '<numFmt numFmtId="167" formatCode="#,##0.##"/><numFmt numFmtId="168" formatCode="0.0%"/></numFmts>' +
  '<fonts count="11"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
  '<font><i/><sz val="10"/><color rgb="FF595959"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="14"/><color rgb="FF1C2833"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF566573"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="12"/><color rgb="FF2C3E50"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
  '<font><sz val="10"/><color rgb="FF1C2833"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FF1C2833"/><name val="Calibri"/></font></fonts>' +
  '<fills count="8"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFD9EAF7"/><bgColor indexed="64"/></patternFill></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF9E6"/><bgColor indexed="64"/></patternFill></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FF2C3E50"/><bgColor indexed="64"/></patternFill></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFEBF2F7"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="5"><border><left/><right/><top/><bottom/><diagonal/></border>' +
  '<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>' +
  '<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="medium"><color rgb="FF1F4E78"/></top><bottom style="medium"><color rgb="FF1F4E78"/></bottom><diagonal/></border>' +
  '<border><left style="thin"><color rgb="FFD5D8DC"/></left><right style="thin"><color rgb="FFD5D8DC"/></right><top style="thin"><color rgb="FFD5D8DC"/></top><bottom style="thin"><color rgb="FFD5D8DC"/></bottom><diagonal/></border><border><left style="thin"><color rgb="FFD5D8DC"/></left><right style="thin"><color rgb="FFD5D8DC"/></right><top style="thin"><color rgb="FFD5D8DC"/></top><bottom style="double"><color rgb="FF2C3E50"/></bottom><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="33">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +                                                                  // plain
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center"/></xf>' +     // title
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"><alignment wrapText="1" vertical="top"/></xf>' +         // note
  '<xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment wrapText="1" vertical="center" horizontal="center"/></xf>' + // head
  '<xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center"/></xf>' + // group
  '<xf numFmtId="164" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' + // date
  '<xf numFmtId="165" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>' +             // inTrays
  '<xf numFmtId="166" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>' +             // inMoney
  '<xf numFmtId="165" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>' +             // autoTrays
  '<xf numFmtId="166" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>' +             // autoMoney
  '<xf numFmtId="0" fontId="3" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center"/></xf>' + // autoText
  '<xf numFmtId="165" fontId="3" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' +             // totTrays
  '<xf numFmtId="166" fontId="3" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' +             // totMoney
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment wrapText="1" vertical="top"/></xf>' +       // text
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"/>' +                                    // totLabel
  '<xf numFmtId="166" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>' +             // int
  '<xf numFmtId="166" fontId="3" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' +             // totInt
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +                                                   // sect
  '<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +                  // R.title
  '<xf numFmtId="0" fontId="6" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +                  // R.sub
  '<xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +                  // R.sect
  '<xf numFmtId="0" fontId="8" fillId="6" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>' + // R.head
  '<xf numFmtId="0" fontId="9" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>' + // R.text
  '<xf numFmtId="0" fontId="9" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' + // R.note
  '<xf numFmtId="167" fontId="9" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>' + // R.n2
  '<xf numFmtId="165" fontId="9" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>' + // R.n00
  '<xf numFmtId="166" fontId="9" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>' + // R.n0
  '<xf numFmtId="168" fontId="9" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>' + // R.pct
  '<xf numFmtId="0" fontId="10" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>' + // R.totText
  '<xf numFmtId="167" fontId="10" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>' + // R.tot2
  '<xf numFmtId="165" fontId="10" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>' + // R.tot00
  '<xf numFmtId="166" fontId="10" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>' + // R.tot0
  '<xf numFmtId="168" fontId="10" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>' + // R.totPct
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

export function xlsx(sheets: Sheet[], props: { title: string; creator: string }): Uint8Array {
  const names = sheetNames(sheets.map((s) => s.name));
  // sheets with charts: one drawing each, charts numbered across the workbook
  let nChart = 0;
  const drawn = sheets.map((sh, i) => ({ sh, i, first: 0 })).filter((x) => x.sh.charts?.length).map((x) => { x.first = nChart; nChart += x.sh.charts!.length; return x; });
  const ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    drawn.map(({ i }) => `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('') +
    drawn.flatMap(({ first, sh }) => sh.charts!.map((_, k) => `<Override PartName="/xl/charts/chart${first + k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`)).join('') +
    '</Types>';
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(ct),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'),
    'docProps/core.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
      `<dc:title>${esc(props.title)}</dc:title><dc:creator>${esc(props.creator)}</dc:creator></cp:coreProperties>`),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(STYLES),
  };
  sheets.forEach((sh, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml({ ...sh, name: names[i] })); });
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  for (const { sh, i, first } of drawn) {
    files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${i + 1}.xml"/></Relationships>`);
    files[`xl/drawings/drawing${i + 1}.xml`] = strToU8(drawingXml(sh.charts!, first));
    files[`xl/drawings/_rels/drawing${i + 1}.xml.rels`] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sh.charts!.map((_, k) => `<Relationship Id="rId${k + 1}" Type="${REL}/chart" Target="../charts/chart${first + k + 1}.xml"/>`).join('') + '</Relationships>');
    sh.charts!.forEach((ch, k) => { files[`xl/charts/chart${first + k + 1}.xml`] = strToU8(chartXml(names[i], ch)); });
  }
  return zipSync(files, { level: 6 });
}
