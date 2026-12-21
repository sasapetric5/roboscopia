import json, sys
from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak

def main(out):
    out.mkdir(parents=True, exist_ok=True)
    styles=getSampleStyleSheet()
    pdf=out/"roboscopia-synthetic-spec.pdf"
    story=[Paragraph("ROBOSCOPIA SYNTHETIC TECHNICAL SPECIFICATION",styles["Title"]),Spacer(1,8*mm),
      Paragraph("Model identity: Spot (synthetic benchmark specimen)",styles["Heading2"]),
      Paragraph("Revision ROBOSCOPIA-BENCH-001. Fictional values for internal parser tests only.",styles["BodyText"]),
      Spacer(1,5*mm),Paragraph("Performance specifications",styles["Heading2"])]
    rows=[["Specification","Value","Unit"],["Maximum payload","14","kg"],["Maximum speed","1.6","m/s"],
      ["Mass with battery","33.8","kg"],["Battery capacity","564","Wh"]]
    table=Table(rows,colWidths=[75*mm,30*mm,25*mm],repeatRows=1)
    table.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0),colors.lightgrey),("GRID",(0,0),(-1,-1),0.7,colors.black),("FONTNAME",(0,0),(-1,0),"Helvetica-Bold"),("ALIGN",(1,1),(-1,-1),"CENTER")]))
    story += [table,PageBreak(),Paragraph("Model identity: Spot",styles["Heading2"]),Paragraph("Second page for page-count testing. All data are fictional.",styles["BodyText"])]
    SimpleDocTemplate(str(pdf),pagesize=A4).build(story)

    # A separate large, original PDF proves range-backed parsing beyond the old
    # 4 MiB / 10-page intake limits without adding huge extracted text.
    large=out/"roboscopia-synthetic-range-spec.pdf"
    c=canvas.Canvas(str(large),pagesize=A4,pageCompression=0)
    width,height=A4
    for page in range(1,13):
        c.setFont("Helvetica-Bold",14)
        c.drawString(20*mm,height-25*mm,"ROBOSCOPIA RANGE FIXTURE — PAGE "+str(page))
        c.setFont("Helvetica",10)
        c.drawString(20*mm,height-35*mm,"Synthetic parser test only; no manufacturer claims.")
        if page==1:
            # PDF comments are ignored by the content interpreter, keeping the
            # extracted text small while making the source representation >4 MiB.
            for _ in range(1400):
                c._code.append("%"+("x"*4000))
        c.showPage()
    c.save()
    if large.stat().st_size <= 4*1024*1024:
        raise RuntimeError("RANGE_FIXTURE_NOT_LARGE_ENOUGH")

    manifest={"schemaVersion":"1.2.0","fixtures":[
      {"id":"synthetic-spec-table-v1","path":str(pdf),"timeoutMs":300000,"expectedPageCount":2,
       "rights":{"processingPermitted":True,"reviewer":"ROBOSCOPIA test fixture","basis":"Original synthetic content authored in this repository."},
       "expectedEvidence":[{"id":"model","text":"Model identity: Spot"},{"id":"payload","text":"Maximum payload 14 kg"},{"id":"speed","text":"Maximum speed 1.6 m/s"},{"id":"mass","text":"Mass with battery 33.8 kg"},{"id":"battery","text":"Battery capacity 564 Wh"}],
       "expectedTableRows":[["Maximum payload","14","kg"],["Maximum speed","1.6","m/s"],["Mass with battery","33.8","kg"],["Battery capacity","564","Wh"]]},
      {"id":"synthetic-range-over-4mib-12-pages-v1","path":str(large),"timeoutMs":300000,"expectedPageCount":12,
       "rights":{"processingPermitted":True,"reviewer":"ROBOSCOPIA test fixture","basis":"Original synthetic content authored in this repository."},
       "expectedEvidence":[{"id":"page-1","text":"PAGE 1"},{"id":"page-12","text":"PAGE 12"}]}]}
    (out/"parser-benchmark-manifest.json").write_text(json.dumps(manifest,indent=2)+"\\n",encoding="utf-8")
    print(pdf)
    print(large)
if __name__=="__main__": main(Path(sys.argv[1] if len(sys.argv)>1 else "artifacts/parser-fixtures").resolve())
