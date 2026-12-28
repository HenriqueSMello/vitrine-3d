// Tira o fundo de uma foto usando o recorte do próprio macOS (Vision, macOS 14 ou mais novo). Nada sai do computador.
//   swift tools/recortar.swift entrada.jpg saida.png
import CoreImage
import Foundation
import Vision

func parar(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(1) }

let a = CommandLine.arguments
guard a.count == 3 else { parar("uso: recortar entrada saida.png") }
guard let foto = CIImage(contentsOf: URL(fileURLWithPath: a[1]), options: [.applyOrientationProperty: true]) else { parar("não consegui abrir a foto") }
let pedido = VNGenerateForegroundInstanceMaskRequest()
let leitor = VNImageRequestHandler(ciImage: foto)
do {
  try leitor.perform([pedido])
  guard let r = pedido.results?.first, !r.allInstances.isEmpty else { parar("não encontrei um tênis separado do fundo") }
  let pixels = try r.generateMaskedImage(ofInstances: r.allInstances, from: leitor, croppedToInstancesExtent: true)
  let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
  try CIContext().writePNGRepresentation(of: CIImage(cvPixelBuffer: pixels), to: URL(fileURLWithPath: a[2]), format: .RGBA8, colorSpace: sRGB)
} catch { parar("o recorte falhou: \(error.localizedDescription)") }
