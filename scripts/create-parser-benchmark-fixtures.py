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
        c.showPage()
    c.save()

    # Enlarge the representation with an unreferenced incremental-update stream.
    # Unlike giant page-content comments, this keeps PDF.js page parsing bounded:
    # the xref contains the object, but no page or catalog references it.
    import re
    original=large.read_bytes()
    startxref_matches=list(re.finditer(rb"startxref\s+(\d+)\s+%%EOF",original))
    if not startxref_matches:
        raise RuntimeError("RANGE_FIXTURE_STARTXREF_MISSING")
    previous_xref=int(startxref_matches[-1].group(1))
    trailer_start=original.rfind(b"trailer",0,startxref_matches[-1].start())
    trailer=original[trailer_start:startxref_matches[-1].start()]
    size_match=re.search(rb"/Size\s+(\d+)",trailer)
    root_match=re.search(rb"/Root\s+(\d+\s+\d+\s+R)",trailer)
    if not size_match or not root_match:
        raise RuntimeError("RANGE_FIXTURE_TRAILER_INVALID")
    object_number=int(size_match.group(1))
    padding=b"x"*(5*1024*1024)
    with large.open("ab") as stream:
        object_offset=stream.tell()
        stream.write(("\n"+str(object_number)+" 0 obj\n<< /Length "+str(len(padding))+" >>\nstream\n").encode("ascii"))
        stream.write(padding)
        stream.write(b"\nendstream\nendobj\n")
        xref_offset=stream.tell()
        xref_entry=f"{object_offset:010d} 00000 n \n"
        stream.write(("xref\n"+str(object_number)+" 1\n"+xref_entry).encode("ascii"))
        stream.write(("trailer\n<< /Size "+str(object_number+1)+" /Root "+root_match.group(1).decode("ascii")+" /Prev "+str(previous_xref)+" >>\nstartxref\n"+str(xref_offset)+"\n%%EOF\n").encode("ascii"))
    if large.stat().st_size <= 4*1024*1024:
        raise RuntimeError("RANGE_FIXTURE_NOT_LARGE_ENOUGH")

    # Ten-page fixture for the authorized Range intake integration in Workerd.
    authorized=out/"roboscopia-synthetic-authorized-range-spec.pdf"
    c=canvas.Canvas(str(authorized),pagesize=A4,pageCompression=0)
    for page in range(1,11):
        c.setFont("Helvetica-Bold",14)
        c.drawString(20*mm,height-25*mm,"ROBOSCOPIA AUTHORIZED RANGE FIXTURE — PAGE "+str(page))
        c.setFont("Helvetica",10)
        c.drawString(20*mm,height-35*mm,"Synthetic parser test only; no manufacturer claims.")
        c.showPage()
    c.save()
    authorized_original=authorized.read_bytes()
    authorized_xrefs=list(re.finditer(rb"startxref\\s+(\\d+)\\s+%%EOF",authorized_original))
    if not authorized_xrefs:
        raise RuntimeError("AUTHORIZED_RANGE_FIXTURE_STARTXREF_MISSING")
    authorized_previous_xref=int(authorized_xrefs[-1].group(1))
    authorized_trailer_start=authorized_original.rfind(b"trailer",0,authorized_xrefs[-1].start())
    authorized_trailer=authorized_original[authorized_trailer_start:authorized_xrefs[-1].start()]
    authorized_size_match=re.search(rb"/Size\\s+(\\d+)",authorized_trailer)
    authorized_root_match=re.search(rb"/Root\\s+(\\d+\\s+\\d+\\s+R)",authorized_trailer)
    if not authorized_size_match or not authorized_root_match:
        raise RuntimeError("AUTHORIZED_RANGE_FIXTURE_TRAILER_INVALID")
    authorized_object_number=int(authorized_size_match.group(1))
    with authorized.open("ab") as stream:
        authorized_object_offset=stream.tell()
        stream.write(("\\n"+str(authorized_object_number)+" 0 obj\\n<< /Length "+str(len(padding))+" >>\\nstream\\n").encode("ascii"))
        stream.write(padding)
        stream.write(b"\\nendstream\\nendobj\\n")
        authorized_xref_offset=stream.tell()
        authorized_xref_entry=f"{authorized_object_offset:010d} 00000 n \\n"
        stream.write(("xref\\n"+str(authorized_object_number)+" 1\\n"+authorized_xref_entry).encode("ascii"))
        stream.write(("trailer\\n<< /Size "+str(authorized_object_number+1)+" /Root "+authorized_root_match.group(1).decode("ascii")+" /Prev "+str(authorized_previous_xref)+" >>\\nstartxref\\n"+str(authorized_xref_offset)+"\\n%%EOF\\n").encode("ascii"))
    if authorized.stat().st_size <= 4*1024*1024:
        raise RuntimeError("AUTHORIZED_RANGE_FIXTURE_NOT_LARGE_ENOUGH")

    manifest={"schemaVersion":"1.2.0","fixtures":[
      {"id":"synthetic-spec-table-v1","path":str(pdf),"timeoutMs":300000,"expectedPageCount":2,
       "rights":{"processingPermitted":True,"reviewer":"ROBOSCOPIA test fixture","basis":"Original synthetic content authored in this repository."},
       "expectedEvidence":[{"id":"model","text":"Model identity: Spot"},{"id":"payload","text":"Maximum payload 14 kg"},{"id":"speed","text":"Maximum speed 1.6 m/s"},{"id":"mass","text":"Mass with battery 33.8 kg"},{"id":"battery","text":"Battery capacity 564 Wh"}],
       "expectedTableRows":[["Maximum payload","14","kg"],["Maximum speed","1.6","m/s"],["Mass with battery","33.8","kg"],["Battery capacity","564","Wh"]]},
      {"id":"synthetic-range-over-4mib-12-pages-v1","path":str(large),"timeoutMs":300000,"expectedPageCount":12,
       "rights":{"processingPermitted":True,"reviewer":"ROBOSCOPIA test fixture","basis":"Original synthetic content authored in this repository."},
       "expectedEvidence":[{"id":"page-1","text":"PAGE 1"},{"id":"page-12","text":"PAGE 12"}]},
      {"id":"synthetic-authorized-range-over-4mib-10-pages-v1","path":str(authorized),"timeoutMs":300000,"expectedPageCount":10,
       "rights":{"processingPermitted":True,"reviewer":"ROBOSCOPIA test fixture","basis":"Original synthetic content authored in this repository."},
       "expectedEvidence":[{"id":"page-1","text":"PAGE 1"},{"id":"page-10","text":"PAGE 10"}]}]}
    (out/"parser-benchmark-manifest.json").write_text(json.dumps(manifest,indent=2)+"\n",encoding="utf-8")
    print(pdf)
    print(large)
if __name__=="__main__": main(Path(sys.argv[1] if len(sys.argv)>1 else "artifacts/parser-fixtures").resolve())    manifest={"schemaVersion":"1.2.0","fixtures":[
      {"id":"synthetic-spec-table-v1","path":str(pdf),"timeoutMs":300000,"expectedPageCount":2,
       "rights":{"processingPermitted":True,"reviewer":"ROBOSCOPIA test fixture","basis":"Original synthetic content authored in this repository."},
       "expectedEvidence":[{"id":"model","text":"Model identity: Spot"},{"id":"payload","text":"Maximum payload 14 kg"},{"id":"speed","text":"Maximum speed 1.6 m/s"},{"id":"mass","text":"Mass with battery 33.8 kg"},{"id":"battery","text":"Battery capacity 564 Wh"}],
       "expectedTableRows":[["Maximum payload","14","kg"],["Maximum speed","1.6","m/s"],["Mass with battery","33.8","kg"],["Battery capacity","564","Wh"]]},
      {"id":"synthetic-range-over-4mib-12-pages-v1","path":str(large),"timeoutMs":300000,"expectedPageCount":12,
       "rights":{"processingPermitted":True,"reviewer":"ROBOSCOPIA test fixture","basis":"Original synthetic content authored in this repository."},
       "expectedEvidence":[{"id":"page-1","text":"PAGE 1"},{"id":"page-12","text":"PAGE 12"}]},
      {"id":"synthetic-authorized-range-over-4mib-10-pages-v1","path":str(authorized),"timeoutMs":300000,"expectedPageCount":10,
       "rights":{"processingPermitted":True,"reviewer":"ROBOSCOPIA test fixture","basis":"Original synthetic content authored in this repository."},
       "expectedEvidence":[{"id":"page-1","text":"PAGE 1"},{"id":"page-10","text":"PAGE 10"}]}]}
    (out/"parser-benchmark-manifest.json").write_text(json.dumps(manifest,indent=2)+"\n",encoding="utf-8")
    print(pdf)
    print(large)
if __name__=="__main__": main(Path(sys.argv[1] if len(sys.argv)>1 else "artifacts/parser-fixtures").resolve())
