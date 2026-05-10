import argparse
from pathlib import Path

from PIL import Image


def main():
    parser = argparse.ArgumentParser(description="Stitch numbered PNG frames into a sprite sheet.")
    parser.add_argument("--input-dir", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--columns", type=int, default=4)
    parser.add_argument("--rows", type=int, default=4)
    parser.add_argument("--frame-width", type=int, default=64)
    parser.add_argument("--frame-height", type=int, default=64)
    parser.add_argument("--count", type=int, default=16)
    args = parser.parse_args()

    input_dir = Path(args.input_dir)
    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    canvas = Image.new("RGBA", (args.columns * args.frame_width, args.rows * args.frame_height), (0, 0, 0, 0))

    for index in range(args.count):
      frame_path = input_dir / f"frame-{index:02d}.png"
      if not frame_path.exists():
          raise FileNotFoundError(f"Missing frame: {frame_path}")

      frame = Image.open(frame_path).convert("RGBA")
      if frame.size != (args.frame_width, args.frame_height):
          frame = frame.resize((args.frame_width, args.frame_height), Image.NEAREST)

      column = index % args.columns
      row_from_top = index // args.columns
      x = column * args.frame_width
      y = row_from_top * args.frame_height
      canvas.alpha_composite(frame, (x, y))

    canvas.save(output_path)


if __name__ == "__main__":
    main()
