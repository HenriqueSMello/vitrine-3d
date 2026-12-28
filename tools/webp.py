"""Apara a sobra transparente e grava em WebP. Uso: webp.py entrada.png saida.webp lado_maximo. Precisa do Pillow."""
import sys

from PIL import Image

entrada, saida, lado = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = Image.open(entrada).convert("RGBA")
# Sobra em volta encolhe o tênis no provador: corta rente ao que é visível
caixa = im.getchannel("A").point(lambda v: 255 if v > 40 else 0).getbbox()
if not caixa:
    sys.exit("a foto ficou vazia depois do recorte")
im = im.crop(caixa)
im.thumbnail((lado, lado), Image.LANCZOS)
im.save(saida, quality=86, method=6)
