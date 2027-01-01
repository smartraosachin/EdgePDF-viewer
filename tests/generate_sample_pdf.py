import os

OUT_PATH = os.path.join(os.path.dirname(__file__), "fixtures", "sample.pdf")
os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)


def build_pdf(pages_streams):
    objects = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    font_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    bold_font_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    pages_kid_refs = []
    pages_placeholder_idx = len(objects)
    objects.append(b"")  # placeholder for /Pages
    pages_obj_id = pages_placeholder_idx + 1

    for stream_bytes in pages_streams:
        content_header = f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
        content_id = add_obj(content_header + stream_bytes + b"\nendstream")
        page_dict = (
            f"<< /Type /Page /Parent {pages_obj_id} 0 R "
            f"/MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font_id} 0 R /F2 {bold_font_id} 0 R >> >> "
            f"/Contents {content_id} 0 R >>"
        ).encode("ascii")
        page_id = add_obj(page_dict)
        pages_kid_refs.append(f"{page_id} 0 R")

    kids_str = " ".join(pages_kid_refs)
    objects[pages_placeholder_idx] = (
        f"<< /Type /Pages /Kids [ {kids_str} ] /Count {len(pages_kid_refs)} >>"
    ).encode("ascii")

    catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_obj_id} 0 R >>".encode("ascii"))

    buf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for idx, obj in enumerate(objects, start=1):
        offsets.append(len(buf))
        buf.extend(f"{idx} 0 obj\n".encode("ascii"))
        buf.extend(obj)
        buf.extend(b"\nendobj\n")

    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buf.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("ascii"))

    buf.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(buf)


page1 = b"""
0.18 0.36 0.72 rg
54 700 504 52 re f
1 1 1 rg
BT /F2 22 Tf 72 720 Td (EdgePDF Reader Verification Page 1) Tj ET
0.1 0.1 0.15 rg
BT /F1 13 Tf 72 650 Td (Full screen should stretch this PDF page across 100% of screen width.) Tj ET
BT /F1 13 Tf 72 624 Td (Searchable token: EDGE_TO_EDGE_VERIFIED) Tj ET
0.9 0.93 0.98 rg
72 480 468 110 re f
0.15 0.25 0.45 rg
BT /F2 15 Tf 92 540 Td (Left margin 72pt, right margin 72pt inside PDF MediaBox [0 0 612 792]) Tj ET
"""

page2 = b"""
0.12 0.48 0.36 rg
54 700 504 52 re f
1 1 1 rg
BT /F2 22 Tf 72 720 Td (EdgePDF Reader Verification Page 2) Tj ET
0.1 0.1 0.15 rg
BT /F1 13 Tf 72 650 Td (Second page confirms multi-page lazy rendering and scrolling.) Tj ET
"""

with open(OUT_PATH, "wb") as f:
    f.write(build_pdf([page1.strip(), page2.strip()]))

print(f"Wrote sample PDF to {OUT_PATH} ({os.path.getsize(OUT_PATH)} bytes)")
