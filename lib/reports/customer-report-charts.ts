import JSZip from "jszip";
import type { CustomerNumberSummary } from "./customer-number-summary";
import { CUSTOMER_COLORS } from "./customer-report-presentation";

const xml = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]!));
function column(n: number): string { let result = ""; while (n) { n--; result = String.fromCharCode(65 + n % 26) + result; n = Math.floor(n / 26); } return result; }
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
type Chart = { sheet: number; name: string; summary: CustomerNumberSummary; online: boolean };

/** ExcelJS has no chart writer. Add native, cell-linked OOXML charts after serialization. */
export async function addCustomerReportCharts(bytes: Uint8Array, charts: Chart[], from: string, to: string) {
  const zip = await JSZip.loadAsync(bytes);
  let types = await zip.file("[Content_Types].xml")!.async("string");
  for (const [index, chart] of charts.entries()) {
    if (!chart.summary.columns.length) continue;
    const id = index + 1;
    const sheetName = xml(`'${chart.name.replace(/'/g, "''")}'`);
    const last = column(chart.summary.columns.length + 1);
    const categories = chart.summary.columns.map((name, i) => `<c:pt idx="${i}"><c:v>${xml(name)}</c:v></c:pt>`).join("");
    const series = [
      { label: "Existing Customers", color: CUSTOMER_COLORS.green },
      { label: "New Customers", color: CUSTOMER_COLORS.orange },
      ...chart.online ? [] : [{ label: "Foreign Customers", color: CUSTOMER_COLORS.foreign }],
    ].map((series, i) => {
      const rowIndex = chart.summary.rows.findIndex(row => row.label === series.label);
      if (rowIndex < 0) throw new Error(`Missing chart series: ${series.label}`);
      const row = rowIndex + 5;
      const values = chart.summary.rows[rowIndex].counts.map((value, n) => `<c:pt idx="${n}"><c:v>${value}</c:v></c:pt>`).join("");
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${series.label}</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="${series.color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:cat><c:strRef><c:f>${sheetName}!$B$4:$${last}$4</c:f><c:strCache><c:ptCount val="${chart.summary.columns.length}"/>${categories}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${sheetName}!$B$${row}:$${last}$${row}</c:f><c:numCache><c:formatCode>0</c:formatCode><c:ptCount val="${chart.summary.columns.length}"/>${values}</c:numCache></c:numRef></c:val></c:ser>`;
    }).join("");
    const title = `${chart.online ? "Online merchant wise Existing & New" : "Shop-wise Existing, New & Foreign"} Customer Analysis (${from} to ${to})`;
    const font = '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000" b="1"><a:solidFill><a:srgbClr val="595959"/></a:solidFill><a:latin typeface="Calibri"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>';
    zip.file(`xl/charts/chart${id}.xml`, `${declaration}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${office}"><c:lang val="en-US"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1200" b="1"/><a:t>${xml(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:dLbls><c:numFmt formatCode="0" sourceLinked="0"/>${font}<c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/></c:dLbls><c:gapWidth val="100"/><c:overlap val="0"/><c:axId val="100"/><c:axId val="200"/></c:barChart><c:catAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${font}<c:crossAx val="200"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:tickLblSkip val="1"/><c:tickMarkSkip val="1"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="200"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="D4D4D4"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${font}<c:crossAx val="100"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/>${font}</c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="zero"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="F2F2F2"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr>${font}</c:chartSpace>`);
    zip.file(`xl/drawings/drawing${id}.xml`, `${declaration}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>${Math.max(8, chart.summary.columns.length + 3)}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="8763000" cy="5429250"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id + 1}" name="Customer analysis ${id}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${office}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`);
    zip.file(`xl/drawings/_rels/drawing${id}.xml.rels`, `${declaration}<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/chart" Target="../charts/chart${id}.xml"/></Relationships>`);
    const path = `xl/worksheets/sheet${chart.sheet}.xml`;
    const worksheet = await zip.file(path)!.async("string");
    if (worksheet.includes("<drawing ")) throw new Error("Customer summary already contains a drawing");
    zip.file(path, worksheet.replace("</worksheet>", `<drawing xmlns:r="${office}" r:id="rIdCustomerChart"/></worksheet>`));
    const relPath = `xl/worksheets/_rels/sheet${chart.sheet}.xml.rels`;
    const rels = await zip.file(relPath)?.async("string") ?? `${declaration}<Relationships xmlns="${relationships}"></Relationships>`;
    zip.file(relPath, rels.replace("</Relationships>", `<Relationship Id="rIdCustomerChart" Type="${office}/drawing" Target="../drawings/drawing${id}.xml"/></Relationships>`));
    types = types.replace("</Types>", `<Override PartName="/xl/drawings/drawing${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`);
  }
  zip.file("[Content_Types].xml", types);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
