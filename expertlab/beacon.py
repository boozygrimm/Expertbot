"""Fixed public test card, independent of zlib compressor versions."""
import base64
import struct
import zlib


def chunk(tag, body):
    return struct.pack('>I', len(body)) + tag + body + struct.pack('>I', zlib.crc32(tag+body))


def card():
    # 32 pixels wide, 1-bit indexed colour. One uncompressed DEFLATE block.
    rows = []
    for y in range(32):
        bits = 0
        for x in range(32):
            d = abs(2*x-31)
            roof = 3 <= y <= 17 and abs(d-2*(y-3)) <= 2
            walls = (16 <= y <= 27 and d in (19,21)) or (y in (26,27) and d < 21)
            window = 14 <= y <= 21 and 3 <= d <= 7 and y not in (17,18)
            bits = bits*2 + int(roof or walls or window)
        rows.append(b'\0'+bits.to_bytes(4, 'big'))
    raw = b''.join(rows)
    block = b'\x78\x01\x01' + struct.pack('<HH', len(raw), 65535-len(raw)) + raw
    block += struct.pack('>I', zlib.adler32(raw))
    header = struct.pack('>IIBBBBB', 32, 32, 1, 3, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'PLTE', bytes.fromhex('132440ffca60'))
            + chunk(b'IDAT', block) + chunk(b'IEND', b''))


if __name__ == '__main__':
    print(base64.b64encode(card()).decode('ascii'))
