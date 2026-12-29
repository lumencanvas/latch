use super::*;

/// The plainest Draco file there is: a mesh written in order, its values as they are
/// (`tests/helpers/dracoGltf.ts` writes the same).
fn file(points: &[[f32; 3]], colours: &[[u8; 3]], triangles: &[u32]) -> Vec<u8> {
    let varint = |mut n: u32, out: &mut Vec<u8>| {
        while n >= 128 {
            out.push((n & 127) as u8 | 128);
            n >>= 7;
        }
        out.push(n as u8);
    };
    let mut out = b"DRACO\x02\x02\x01\x00\x00\x00".to_vec();
    varint(triangles.len() as u32 / 3, &mut out);
    varint(points.len() as u32, &mut out);
    out.push(1); // the indices as they are, in the fewest bytes the points need
    for i in triangles {
        match points.len() {
            n if n < 1 << 8 => out.push(*i as u8),
            n if n < 1 << 16 => out.extend((*i as u16).to_le_bytes()),
            n if n < 1 << 21 => varint(*i, &mut out),
            _ => out.extend(i.to_le_bytes()),
        }
    }
    out.extend([1, 2, 0, 9, 3, 0, 0, 2, 2, 3, 0]);
    varint(300, &mut out);
    out.extend([0, 0]);
    points.iter().flatten().for_each(|v| out.extend(v.to_le_bytes()));
    colours.iter().for_each(|c| out.extend(c));
    out
}

const SQUARE: [[f32; 3]; 4] = [[-1.0, -1.0, 0.0], [1.0, -1.0, 0.25], [1.0, 1.0, 0.0], [-1.0, 1.0, -0.5]];
const COLOURS: [[u8; 3]; 4] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [9, 8, 7]];
const INDEX: [u32; 6] = [0, 1, 2, 0, 2, 3];

fn floats(bytes: &[u8]) -> Vec<f32> {
    bytes.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect()
}

#[test]
fn a_mesh_comes_out_as_it_went_in() {
    let mesh = decode(&file(&SQUARE, &COLOURS, &INDEX), &[(300, Kind::U8), (0, Kind::F32)]).unwrap();
    assert_eq!((mesh.points, &mesh.indices[..]), (4, &INDEX[..]));
    assert_eq!(mesh.attributes[0], Attribute { size: 3, bytes: COLOURS.concat() });
    assert_eq!((mesh.attributes[1].size, floats(&mesh.attributes[1].bytes)), (3, SQUARE.concat()));
}

#[test]
fn a_file_it_cannot_read_says_why() {
    let good = file(&SQUARE, &COLOURS, &INDEX);
    let said = |f: &[u8]| decode(f, &[(0, Kind::F32)]).unwrap_err();
    let mut other = good.clone();
    other[..5].fill(0);
    assert_eq!(said(&other), Failure::Decoding("Not a Draco file.".into()));
    other[7] = 7;
    assert_eq!((said(&other), said(b"DRACO")), (Failure::Kind, Failure::Kind));
    let mut cloud = good.clone();
    cloud[7] = 0;
    assert_eq!(said(&cloud), Failure::Decoding("Unsupported geometry type.".into()));
    // Cut short anywhere, it's an error, never a trap or a mesh of nothing.
    for len in 8..good.len() {
        assert!(matches!(said(&good[..len]), Failure::Decoding(_)), "{len} bytes: {:?}", said(&good[..len]));
    }
    assert_eq!(decode(&good, &[(7, Kind::F32)]).unwrap_err(), Failure::Decoding("it has no attribute 7".into()));
}

/// A mesh past the 16 MB the decoder starts with: its memory grows.
#[test]
fn a_big_mesh_has_the_room_it_needs() {
    let side = 500;
    let at = |i: usize| [(i % side) as f32, (i / side) as f32, (i % 7) as f32];
    let points: Vec<[f32; 3]> = (0..side * side).map(at).collect();
    let quad = |i: usize| [i, i + 1, i + side, i + side, i + 1, i + side + 1].map(|v| v as u32);
    let index: Vec<u32> = (0..side * (side - 1)).filter(|i| i % side != side - 1).flat_map(quad).collect();
    let start = std::time::Instant::now();
    let mesh =
        decode(&file(&points, &vec![[1, 2, 3]; points.len()], &index), &[(0, Kind::F32), (300, Kind::U8)]).unwrap();
    println!("{} triangles in {:?}", index.len() / 3, start.elapsed());
    assert_eq!(mesh.indices, index);
    assert_eq!(floats(&mesh.attributes[0].bytes), points.concat());
}
