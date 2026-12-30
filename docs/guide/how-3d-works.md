# How 3D works

About scenes, cameras, light and materials. To build one step by step, start with [3D, part
1](../tutorials/3d-1-shape.md).

## A film set

Every 3D flow has the same four parts:

| On a film set | In LATCH |
|---|---|
| Things in front of the camera | shapes, models and lights: **Box 3D**, **Torus 3D**, **3D Model**, **Point Light** |
| The set they stand on | **Scene 3D** |
| The camera | **Camera 3D** |
| Developing the film | **Render 3D** |

Until the Render, there's no picture, only a description of a place. The Render works out what the camera would see
and gives a texture. From there it's a picture like any other: you can blur it, fold it into a kaleidoscope, or put
it on a wall.

This also means one Scene can be filmed by two Cameras, with a Render each.

## Where things are

Places are three numbers. **X** is across, **Y** is up, and **Z** is towards you. The middle of everything is 0, 0, 0,
and that's where a new shape appears.

If you can't see something, it's nearly always in one of these places: behind the camera, inside another thing, or so
far off that it's a speck. Set the camera's **Mode** to *Orbit* and it always looks at the middle. Then all you
choose is how far (**Distance**) and from where (**Yaw** and **Pitch**).

Turning is in degrees. Shapes don't move themselves: put a **Transform 3D** after one to move, turn or size it.

## What makes it look real

Three things decide how something looks, and people new to 3D usually change the wrong one.

- **Material** is the surface. *Metalness* is whether it's metal. *Roughness* is how polished: 0 is a mirror, 1 is
  chalk.
- **Lights** are lamps. They give a thing a bright side and a dark side.
- **Environment** is everything around it, in every direction. It's what shiny things reflect.

If something looks dull, it's rarely the material. Metal in an empty scene is black, because it has nothing to
reflect. Add an **Environment** first, then lights.

**Bloom**, under **Effects** on the Render, is a camera trick rather than a light. It makes the brightest parts of
the finished picture spill over their edges. If nothing glows, lower its threshold.

## Many copies

Each separate shape is work for your graphics card to set up. A hundred separate boxes, with a hundred wires, is
slow to run and worse to look after. **Instances 3D** sets a shape up once and draws it thousands of times. Give it a
list of numbers and each copy gets its own.

## See also

- [3D nodes](../nodes/3d.md): everything there is.
- [Characters](../nodes/characters.md): people and creatures that move.
