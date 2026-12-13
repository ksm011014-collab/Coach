import argparse
import hashlib
import json
from pathlib import Path

import gdown


FOLDERS = {
    'Skeleton_data': '1P_oKSJSKIX-P1Gg-PNOnf4RF37AuqOOK',
    'Annotation_files': '1hcW_IeHXeGQogWL5iG5cyNpfWsPd5ltn',
}


def main():
    parser = argparse.ArgumentParser(description='Download public BoxingVI skeletons and annotations.')
    parser.add_argument('--output', type=Path, default=Path('artifacts/boxingvi/data'))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for name, folder_id in FOLDERS.items():
        destination = args.output / name
        gdown.download_folder(
            id=folder_id, output=str(destination), quiet=False,
            use_cookies=False, resume=True,
        )
    manifest = {
        'source': 'https://github.com/Bikudebug/BoxingVI',
        'folders': FOLDERS,
        'files': [
            {'path': path.relative_to(args.output).as_posix(),
             'bytes': path.stat().st_size,
             'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
            for path in sorted(args.output.rglob('*')) if path.is_file()
        ],
    }
    (args.output.parent / 'download-manifest.json').write_text(
        json.dumps(manifest, indent=2), encoding='utf-8',
    )
    print(f"Downloaded {len(manifest['files'])} files", flush=True)


if __name__ == '__main__':
    main()
