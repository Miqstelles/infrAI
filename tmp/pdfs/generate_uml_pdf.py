from pathlib import Path

from reportlab.graphics import renderPDF
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A3, A4, landscape, portrait
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph
from svglib.svglib import svg2rlg


ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "output" / "pdf" / "infraAI_Diagramas_UML.pdf"

NAVY = colors.HexColor("#123047")
BLUE = colors.HexColor("#1B6CA8")
LIGHT_BLUE = colors.HexColor("#EAF3F8")
GRAY = colors.HexColor("#5C6873")
LIGHT_GRAY = colors.HexColor("#D9E1E7")
WHITE = colors.white

INSTITUTION = "INSTITUTO FEDERAL DE SÃO PAULO - CAMPUS HORTOLÂNDIA"
COURSE = "Tecnologia em Análise e Desenvolvimento de Sistemas"
SUBJECT = "Disciplina: PSI3"
PROJECT = "infrAI"
TITLE = "MODELAGEM UML DO SISTEMA"
MEMBERS = ["Enzo Rodrigues", "Miquéias Telles", "Joaquin Esteban"]

DIAGRAMS = [
    {
        "number": 1,
        "title": "Diagrama de Casos de Uso",
        "file": "01-casos-de-uso.svg",
        "page_size": portrait(A4),
        "description": (
            "Apresenta os atores e as funcionalidades do MVP, incluindo cadastro, "
            "autenticação, projetos, recomendações, comparação, histórico, exportação "
            "e manutenção do catálogo."
        ),
    },
    {
        "number": 2,
        "title": "Diagrama de Classes do Domínio",
        "file": "02-classes-dominio.svg",
        "page_size": portrait(A3),
        "description": (
            "Representa as entidades centrais, seus atributos, multiplicidades e "
            "relacionamentos, preservando o perfil analisado, as alternativas, os "
            "serviços e os preços utilizados."
        ),
    },
    {
        "number": 3,
        "title": "Diagrama de Atividade - Gerar Recomendação",
        "file": "03-atividade-recomendacao.svg",
        "page_size": landscape(A3),
        "description": (
            "Descreve o fluxo de validação, consulta ao catálogo, integração com o "
            "modelo de linguagem, cálculo determinístico de custos e persistência."
        ),
    },
    {
        "number": 4,
        "title": "Diagrama de Sequência - Geração de Recomendação",
        "file": "04-sequencia-recomendacao.svg",
        "page_size": landscape(A3),
        "description": (
            "Mostra a colaboração temporal entre usuário, interface, API, Recommendation "
            "Engine, banco de dados, API de LLM e Cost Engine."
        ),
    },
    {
        "number": 5,
        "title": "Diagrama de Componentes",
        "file": "05-componentes.svg",
        "page_size": portrait(A4),
        "description": (
            "Apresenta os módulos internos da aplicação Next.js e suas dependências com "
            "Supabase, PostgreSQL, Storage e o provedor de inteligência artificial."
        ),
    },
    {
        "number": 6,
        "title": "Diagrama de Implantação",
        "file": "06-implantacao.svg",
        "page_size": portrait(A4),
        "description": (
            "Representa a distribuição do MVP entre navegador, Vercel, Supabase, "
            "provedor de IA e pipeline de integração contínua no GitHub."
        ),
    },
    {
        "number": 7,
        "title": "Máquina de Estados da Recomendação",
        "file": "07-estados-recomendacao.svg",
        "page_size": landscape(A4),
        "description": (
            "Define os estados PENDENTE, PROCESSANDO, CONCLUIDA e FALHOU, incluindo a "
            "possibilidade de nova tentativa sem alterar recomendações concluídas."
        ),
    },
]


def draw_centered(c, text, y, font="Helvetica", size=11, color=NAVY):
    c.setFont(font, size)
    c.setFillColor(color)
    page_width, _ = c._pagesize
    c.drawCentredString(page_width / 2, y, text)


def draw_cover(c):
    page_width, page_height = portrait(A4)
    c.setPageSize((page_width, page_height))
    c.setFillColor(WHITE)
    c.rect(0, 0, page_width, page_height, fill=1, stroke=0)

    c.setFillColor(NAVY)
    c.rect(0, page_height - 13 * mm, page_width, 13 * mm, fill=1, stroke=0)
    c.setFillColor(BLUE)
    c.rect(0, 0, page_width, 6 * mm, fill=1, stroke=0)

    draw_centered(c, INSTITUTION, page_height - 35 * mm, "Helvetica-Bold", 11)
    draw_centered(c, COURSE, page_height - 43 * mm, "Helvetica", 10, GRAY)
    draw_centered(c, SUBJECT, page_height - 51 * mm, "Helvetica", 10, GRAY)

    c.setFillColor(LIGHT_BLUE)
    c.roundRect(24 * mm, page_height / 2 - 34 * mm, page_width - 48 * mm, 68 * mm, 4 * mm, fill=1, stroke=0)
    draw_centered(c, PROJECT, page_height / 2 + 14 * mm, "Helvetica-Bold", 30, BLUE)
    draw_centered(c, "SISTEMA DE RECOMENDAÇÃO INTELIGENTE", page_height / 2 + 2 * mm, "Helvetica-Bold", 13, NAVY)
    draw_centered(c, "DE INFRAESTRUTURA EM NUVEM", page_height / 2 - 6 * mm, "Helvetica-Bold", 13, NAVY)
    c.setStrokeColor(BLUE)
    c.setLineWidth(1.4)
    c.line(55 * mm, page_height / 2 - 14 * mm, page_width - 55 * mm, page_height / 2 - 14 * mm)
    draw_centered(c, TITLE, page_height / 2 - 25 * mm, "Helvetica-Bold", 16, NAVY)

    draw_centered(c, "Integrantes", 72 * mm, "Helvetica-Bold", 11, NAVY)
    for index, member in enumerate(MEMBERS):
        draw_centered(c, member, (63 - index * 7) * mm, "Helvetica", 11, GRAY)

    draw_centered(c, "Hortolândia - SP", 23 * mm, "Helvetica", 10, NAVY)
    draw_centered(c, "2026", 17 * mm, "Helvetica", 10, NAVY)


def draw_header(c, page_width, page_height):
    c.setFillColor(NAVY)
    c.rect(0, page_height - 12 * mm, page_width, 12 * mm, fill=1, stroke=0)
    c.setFont("Helvetica-Bold", 9)
    c.setFillColor(WHITE)
    c.drawString(15 * mm, page_height - 7.6 * mm, "infrAI - Modelagem UML")
    c.setFont("Helvetica", 8)
    c.drawRightString(page_width - 15 * mm, page_height - 7.6 * mm, "PSI3 - IFSP Campus Hortolândia")


def draw_footer(c, page_width, page_number):
    c.setStrokeColor(LIGHT_GRAY)
    c.setLineWidth(0.6)
    c.line(15 * mm, 15 * mm, page_width - 15 * mm, 15 * mm)
    c.setFont("Helvetica", 7.5)
    c.setFillColor(GRAY)
    c.drawString(15 * mm, 9.5 * mm, "Enzo Rodrigues | Miquéias Telles | Joaquin Esteban")
    c.drawRightString(page_width - 15 * mm, 9.5 * mm, str(page_number))


def draw_overview(c, page_number):
    page_width, page_height = portrait(A4)
    c.setPageSize((page_width, page_height))
    c.setFillColor(WHITE)
    c.rect(0, 0, page_width, page_height, fill=1, stroke=0)
    draw_header(c, page_width, page_height)

    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", 20)
    c.drawString(20 * mm, page_height - 31 * mm, "Apresentação")
    c.setStrokeColor(BLUE)
    c.setLineWidth(2)
    c.line(20 * mm, page_height - 35 * mm, 57 * mm, page_height - 35 * mm)

    body_style = ParagraphStyle(
        "body",
        fontName="Helvetica",
        fontSize=10.5,
        leading=15,
        textColor=GRAY,
        alignment=TA_LEFT,
    )
    intro = Paragraph(
        "Este documento consolida os diagramas UML do MVP do infrAI. As visões "
        "estruturais e comportamentais representam exclusivamente a entrega atual: "
        "recomendação de infraestrutura, comparação de alternativas e estimativa de "
        "custos, sem provisionamento automático de recursos.",
        body_style,
    )
    intro.wrapOn(c, page_width - 40 * mm, 45 * mm)
    intro.drawOn(c, 20 * mm, page_height - 68 * mm)

    c.setFont("Helvetica-Bold", 13)
    c.setFillColor(NAVY)
    c.drawString(20 * mm, page_height - 88 * mm, "Diagramas apresentados")

    y = page_height - 102 * mm
    for diagram in DIAGRAMS:
        c.setFillColor(LIGHT_BLUE)
        c.circle(25 * mm, y + 1.2 * mm, 4.2 * mm, fill=1, stroke=0)
        c.setFillColor(BLUE)
        c.setFont("Helvetica-Bold", 9)
        c.drawCentredString(25 * mm, y - 1.5 * mm, str(diagram["number"]))
        c.setFillColor(NAVY)
        c.setFont("Helvetica-Bold", 10.5)
        c.drawString(34 * mm, y, diagram["title"])
        y -= 15 * mm

    c.setFillColor(LIGHT_BLUE)
    c.roundRect(20 * mm, 28 * mm, page_width - 40 * mm, 31 * mm, 3 * mm, fill=1, stroke=0)
    note_style = ParagraphStyle(
        "note",
        fontName="Helvetica",
        fontSize=9,
        leading=12,
        textColor=NAVY,
        alignment=TA_LEFT,
    )
    note = Paragraph(
        "Nota de escopo: a implantação assistida com Terraform está documentada como "
        "evolução futura e, por isso, não aparece nos diagramas UML do MVP.",
        note_style,
    )
    note.wrapOn(c, page_width - 52 * mm, 22 * mm)
    note.drawOn(c, 26 * mm, 36 * mm)
    draw_footer(c, page_width, page_number)


def draw_diagram_page(c, diagram, page_number):
    page_width, page_height = diagram["page_size"]
    c.setPageSize((page_width, page_height))
    c.setFillColor(WHITE)
    c.rect(0, 0, page_width, page_height, fill=1, stroke=0)
    draw_header(c, page_width, page_height)

    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", 16 if page_width < A3[0] else 18)
    title_y = page_height - 24 * mm
    c.drawString(16 * mm, title_y, f'Figura {diagram["number"]} - {diagram["title"]}')

    c.setStrokeColor(BLUE)
    c.setLineWidth(1.6)
    c.line(16 * mm, title_y - 4 * mm, page_width - 16 * mm, title_y - 4 * mm)

    caption_style = ParagraphStyle(
        "caption",
        fontName="Helvetica",
        fontSize=8.5 if page_width < A3[0] else 9.5,
        leading=11,
        textColor=GRAY,
        alignment=TA_CENTER,
    )
    caption = Paragraph(diagram["description"], caption_style)
    caption_width = page_width - 40 * mm
    _, caption_height = caption.wrap(caption_width, 22 * mm)
    caption_y = 23 * mm
    caption.drawOn(c, 20 * mm, caption_y)

    drawing = svg2rlg(str(ROOT / "docs" / "uml" / diagram["file"]))
    if drawing is None:
        raise RuntimeError(f'Falha ao carregar {diagram["file"]}')

    left = 15 * mm
    right = page_width - 15 * mm
    bottom = caption_y + caption_height + 7 * mm
    top = title_y - 8 * mm
    available_width = right - left
    available_height = top - bottom

    scale = min(available_width / drawing.width, available_height / drawing.height)
    rendered_width = drawing.width * scale
    rendered_height = drawing.height * scale
    x = left + (available_width - rendered_width) / 2
    y = bottom + (available_height - rendered_height) / 2

    drawing.scale(scale, scale)
    renderPDF.draw(drawing, c, x, y)
    draw_footer(c, page_width, page_number)


def build_pdf():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(OUTPUT), pagesize=portrait(A4), pageCompression=1)
    c.setTitle("infrAI - Modelagem UML do Sistema")
    c.setAuthor("Enzo Rodrigues; Miquéias Telles; Joaquin Esteban")
    c.setSubject("Diagramas UML do MVP do sistema infrAI")

    draw_cover(c)
    c.showPage()
    draw_overview(c, 2)

    for page_number, diagram in enumerate(DIAGRAMS, start=3):
        c.showPage()
        draw_diagram_page(c, diagram, page_number)

    c.save()
    print(OUTPUT)


if __name__ == "__main__":
    build_pdf()
