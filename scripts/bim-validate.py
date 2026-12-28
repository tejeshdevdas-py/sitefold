"""Parse, schema-check and tessellate the Sitefold IFC sample in IfcOpenShell."""
import math
import sys

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.shape
import ifcopenshell.util.element
import ifcopenshell.validate


def close(actual, expected):
    assert math.isclose(actual, expected, abs_tol=0.00001), (actual, expected)


model = ifcopenshell.open(sys.argv[1])
repeat = ifcopenshell.open(sys.argv[2])
assert model.schema == "IFC4"
logger = ifcopenshell.validate.json_logger()
ifcopenshell.validate.validate(model, logger, express_rules=True)
assert not logger.statements, "\n".join(str(s) for s in logger.statements)

global_ids = {e.GlobalId: e.is_a() for e in model.by_type("IfcRoot")}
assert len(global_ids) == len(model.by_type("IfcRoot"))
assert global_ids == {e.GlobalId: e.is_a() for e in repeat.by_type("IfcRoot")}
units = model.by_type("IfcProject")[0].UnitsInContext.Units
assert {u.UnitType: u.Name for u in units} == {
    "LENGTHUNIT": "METRE",
    "AREAUNIT": "SQUARE_METRE",
    "VOLUMEUNIT": "CUBIC_METRE",
    "PLANEANGLEUNIT": "RADIAN",
}
levels = model.by_type("IfcBuildingStorey")
assert [s.Elevation for s in levels] == [0, 3.25]
assert len(model.by_type("IfcWall")) == 12
assert len(model.by_type("IfcSlab")) == 4
assert len(model.by_type("IfcOpeningElement")) == 4
assert len(model.by_type("IfcRelFillsElement")) == 2
assert len(model.by_type("IfcSpace")) == 4
assert {e.PredefinedType for e in model.by_type("IfcSanitaryTerminal")} == {"SINK"}
assert {e.PredefinedType for e in model.by_type("IfcElectricAppliance")} == {"ELECTRICCOOKER"}
assert len(model.by_type("IfcFurniture")) == 1

settings = ifcopenshell.geom.settings()
settings.set("use-world-coords", True)

elements = {}
for entity in model.by_type("IfcElement"):
    mesh = ifcopenshell.geom.create_shape(settings, entity)
    verts = ifcopenshell.util.shape.get_vertices(mesh.geometry)
    assert verts.shape[0] >= 8 and all(math.isfinite(v) for row in verts for v in row), entity
    volume = ifcopenshell.util.shape.get_volume(mesh.geometry)
    assert volume > 0, entity
    elements[entity.id()] = verts, volume

for ent in model.by_type("IfcElement"):
    assumptions = ifcopenshell.util.element.get_psets(ent)["Sitefold_Assumptions"]["ModelAssumptions"]
    assert assumptions == ent.Description
    if ent.is_a("IfcWall"):
        assert "Assumed thickness 0.120 m" in assumptions
    if ent.is_a("IfcSlab"):
        assert "Assumed thickness 0.135 m" in assumptions
    if ent.is_a("IfcOpeningElement"):
        assert not ent.ContainedInStructure and len(ent.VoidsElements) == 1
    else:
        assert len(ent.ContainedInStructure) == 1
        assert ent.ContainedInStructure[0].RelatingStructure.is_a("IfcBuildingStorey")

door, = model.by_type("IfcDoor")
opening = door.FillsVoids[0].RelatingOpeningElement
host = opening.VoidsElements[0].RelatingBuildingElement
host_coords, host_volume = elements[host.id()]
close(host_coords[:, 0].min(), 3.94)
close(host_coords[:, 0].max(), 4.06)
close(host_coords[:, 1].min(), -5.94)
close(host_coords[:, 1].max(), -0.06)
close(host_volume, 5.88 * 0.12 * 3 - 0.9 * 0.12 * 2.1)
close(door.OverallHeight, 2.1)
close(door.OverallWidth, 0.9)

window, = model.by_type("IfcWindow")
window_coords, _ = elements[window.id()]
close(window_coords[:, 0].min(), 1.3)
close(window_coords[:, 0].max(), 2.7)
close(window_coords[:, 2].min(), 0.84)
close(window_coords[:, 2].max(), 2.04)
close(window.OverallHeight, 1.2)
close(window.OverallWidth, 1.4)

upper_slab = next(e for e in model.by_type("IfcSlab") if e.Name == "Workshop")
slab_coords, slab_volume = elements[upper_slab.id()]
close(slab_coords[:, 2].max(), 3.25)
close(slab_volume, (26 - 2.78 * 0.88) * 0.135)
flight, = model.by_type("IfcStairFlight")
flight_coords, _ = elements[flight.id()]
close(flight_coords[:, 2].max(), 3.25)
shaft, = upper_slab.HasOpenings
shaft_coords, _ = elements[shaft.RelatedOpeningElement.id()]
for points in (shaft_coords, flight_coords):
    close(points[:, 0].min(), 1.2 - 0.88 / 2)
    close(points[:, 0].max(), 1.2 + 0.88 / 2)
    close(points[:, 1].min(), -3.8 - 2.78 / 2)
    close(points[:, 1].max(), -3.8 + 2.78 / 2)
print(f"IfcOpenShell checked {len(elements)} product meshes, hosted void volumes, SI units, and stable GUIDs.")
