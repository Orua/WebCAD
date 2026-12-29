#pragma once

#include <BRepAdaptor_Surface.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepBuilderAPI_GTransform.hxx>
#include <BRepBuilderAPI_NurbsConvert.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRep_Builder.hxx>
#include <BRepGProp.hxx>
#include <BRep_Tool.hxx>
#include <BRepBndLib.hxx>
#include <Bnd_Box.hxx>
#include <GProp_GProps.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom2d_BSplineCurve.hxx>
#include <Geom2dAPI_Interpolate.hxx>
#include <Standard_Failure.hxx>
#include <GeomAPI_ProjectPointOnSurf.hxx>
#include <GeomProjLib.hxx>
#include <Geom2d_Curve.hxx>
#include <Geom_SphericalSurface.hxx>
#include <TColgp_HArray1OfPnt2d.hxx>
#include <TColStd_HArray1OfReal.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopLoc_Location.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_GTrsf.hxx>
#include <gp_Pnt.hxx>
#include <gp_Vec.hxx>
#include <nlohmann/json.hpp>
#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <limits>
#include <iomanip>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace webcad::deform {
using json = nlohmann::json;
constexpr double pi = 3.141592653589793238462643383279502884;

inline void keys(const json& value, std::initializer_list<const char*> allowed) {
  if (!value.is_object()) throw std::runtime_error("Deformation parameters must be an object");
  std::set<std::string> names;
  for (const char* name : allowed) names.emplace(name);
  for (auto it = value.begin(); it != value.end(); ++it)
    if (!names.count(it.key())) throw std::runtime_error("Unknown deformation parameter: " + it.key());
}

inline double number(const json& value, double minimum, double maximum, const char* name) {
  if (!value.is_number()) throw std::runtime_error(std::string(name) + " must be a finite number");
  const double result = value.get<double>();
  if (!std::isfinite(result) || result < minimum || result > maximum)
    throw std::runtime_error(std::string(name) + " is outside its accepted range");
  return result;
}

inline std::array<double, 3> vector3(const json& value, double limit, const char* name) {
  if (!value.is_array() || value.size() != 3) throw std::runtime_error(std::string(name) + " must contain three values");
  return {number(value[0], -limit, limit, name), number(value[1], -limit, limit, name), number(value[2], -limit, limit, name)};
}

inline int axisIndex(const json& value) {
  if (!value.is_string()) throw std::runtime_error("axis must be x, y, or z");
  const std::string axis = value.get<std::string>();
  if (axis == "x") return 0;
  if (axis == "y") return 1;
  if (axis == "z") return 2;
  throw std::runtime_error("axis must be x, y, or z");
}

inline gp_Pnt from(const std::array<double, 3>& p) { return gp_Pnt(p[0], p[1], p[2]); }
inline std::array<double, 3> toArray(const gp_Pnt& p) { return {p.X(), p.Y(), p.Z()}; }

struct Field {
  std::string kind;
  int axis = 0;
  double x0 = 0, x1 = 1, angle = 0, scale0 = 1, scale1 = 1;
  std::array<double, 3> center{0, 0, 0};
  std::array<int, 3> dims{0, 0, 0};
  std::array<double, 3> lower{0, 0, 0}, upper{0, 0, 0};
  std::map<std::array<int, 3>, std::array<double, 3>> displacements;

  double clampT(double x) const { return std::clamp((x - x0) / (x1 - x0), 0.0, 1.0); }

  static double binomial(int n, int k) {
    if (k < 0 || k > n) return 0;
    double value = 1;
    for (int i = 1; i <= k; ++i) value = value * (n - k + i) / i;
    return value;
  }

  std::array<double, 3> map(const std::array<double, 3>& p) const {
    auto out = p;
    if (kind == "bend") {
      if (p[axis] < x0) return p;
      const double length = x1 - x0, s = std::min(p[axis] - x0, length), theta = angle * s / length, curvature = angle / length;
      if (std::abs(curvature) < 1e-12) return p;
      const int along = axis, normal = (axis + 1) % 3, binormal = (axis + 2) % 3;
      const double offset = p[normal] - center[normal];
      double spineAlong = x0 + std::sin(theta) / curvature;
      double spineNormal = center[normal] + (1.0 - std::cos(theta)) / curvature;
      if (p[along] > x1) { const double tail = p[along] - x1; spineAlong += tail * std::cos(angle); spineNormal += tail * std::sin(angle); }
      out[along] = spineAlong - offset * std::sin(theta);
      out[normal] = spineNormal + offset * std::cos(theta);
      out[binormal] = p[binormal];
      return out;
    }
    if (kind == "twist") {
      const int a = (axis + 1) % 3, b = (axis + 2) % 3;
      const double t = clampT(p[axis]), angleAtPoint = angle * t, c = std::cos(angleAtPoint), s = std::sin(angleAtPoint);
      const double da = p[a] - center[a], db = p[b] - center[b];
      out[a] = center[a] + da * c - db * s;
      out[b] = center[b] + da * s + db * c;
      return out;
    }
    if (kind == "taper") {
      const int a = (axis + 1) % 3, b = (axis + 2) % 3;
      const double s = scale0 + (scale1 - scale0) * clampT(p[axis]);
      out[a] = center[a] + (p[a] - center[a]) * s;
      out[b] = center[b] + (p[b] - center[b]) * s;
      return out;
    }
    if (kind == "ffd") {
      std::array<std::vector<double>, 3> basis;
      for (int d = 0; d < 3; ++d) {
        const double t = (p[d] - lower[d]) / (upper[d] - lower[d]);
        if (t < -1e-8 || t > 1.0 + 1e-8) throw std::runtime_error("FFD bounds must contain every source control point");
        const double u = std::clamp(t, 0.0, 1.0); basis[d].resize(dims[d]);
        for (int i = 0; i < dims[d]; ++i) basis[d][i] = binomial(dims[d] - 1, i) * std::pow(u, i) * std::pow(1.0 - u, dims[d] - 1 - i);
      }
      std::array<double, 3> delta{0, 0, 0};
      for (const auto& item : displacements) {
        const auto& i = item.first; const double weight = basis[0][i[0]] * basis[1][i[1]] * basis[2][i[2]];
        for (int d = 0; d < 3; ++d) delta[d] += weight * item.second[d];
      }
      for (int d = 0; d < 3; ++d) out[d] += delta[d];
      return out;
    }
    throw std::runtime_error("Unsupported deformation field");
  }
};

inline Field parse(const json& params) {
  if (!params.is_object() || !params.contains("kind") || !params["kind"].is_string())
    throw std::runtime_error("Explicit deformation kind is required");
  Field f; f.kind = params["kind"].get<std::string>();
  if (f.kind == "bend" || f.kind == "twist") {
    keys(params, {"kind", "axis", "angleDeg", "rangeMm", "center"}); f.axis = axisIndex(params.at("axis"));
    f.angle = number(params.at("angleDeg"), -170, 170, "angleDeg") * pi / 180.0;
    if (!params.at("rangeMm").is_array() || params.at("rangeMm").size() != 2) throw std::runtime_error("rangeMm must be [start,end]");
    f.x0 = number(params.at("rangeMm")[0], -100000, 100000, "rangeMm[0]");
    f.x1 = number(params.at("rangeMm")[1], -100000, 100000, "rangeMm[1]");
    if (f.x1 - f.x0 < 1e-6) throw std::runtime_error("rangeMm must have positive length");
    if (params.contains("center")) f.center = vector3(params.at("center"), 100000, "center");
    return f;
  }
  if (f.kind == "taper") {
    keys(params, {"kind", "axis", "scaleStart", "scaleEnd", "rangeMm", "center"}); f.axis = axisIndex(params.at("axis"));
    f.scale0 = number(params.at("scaleStart"), 0.05, 20, "scaleStart"); f.scale1 = number(params.at("scaleEnd"), 0.05, 20, "scaleEnd");
    if (!params.contains("rangeMm")) { f.x0 = -100000; f.x1 = 100000; }
    else {
      if (!params.at("rangeMm").is_array() || params.at("rangeMm").size() != 2) throw std::runtime_error("rangeMm must be [start,end]");
      f.x0 = number(params.at("rangeMm")[0], -100000, 100000, "rangeMm[0]"); f.x1 = number(params.at("rangeMm")[1], -100000, 100000, "rangeMm[1]");
      if (f.x1 - f.x0 < 1e-6) throw std::runtime_error("rangeMm must have positive length");
    }
    if (params.contains("center")) f.center = vector3(params.at("center"), 100000, "center");
    return f;
  }
  if (f.kind == "ffd") {
    keys(params, {"kind", "lattice", "displacements"}); const auto& lattice = params.at("lattice"); keys(lattice, {"dims", "boundsMm"});
    if (!lattice.at("dims").is_array() || lattice.at("dims").size() != 3) throw std::runtime_error("lattice.dims must contain three integers");
    int nodes = 1;
    for (int d = 0; d < 3; ++d) {
      if (!lattice.at("dims")[d].is_number_integer()) throw std::runtime_error("FFD lattice dimensions must be integers");
      f.dims[d] = lattice.at("dims")[d].get<int>(); if (f.dims[d] < 2 || f.dims[d] > 8) throw std::runtime_error("FFD lattice dimensions must be between 2 and 8"); nodes *= f.dims[d];
    }
    if (nodes > 512) throw std::runtime_error("FFD lattice exceeds 512 control points");
    const auto& bounds = lattice.at("boundsMm");
    if (!bounds.is_array() || bounds.size() != 2) throw std::runtime_error("lattice.boundsMm must be [[minX,minY,minZ],[maxX,maxY,maxZ]]");
    f.lower = vector3(bounds[0], 100000, "boundsMm.min"); f.upper = vector3(bounds[1], 100000, "boundsMm.max");
    for (int d = 0; d < 3; ++d) if (f.upper[d] - f.lower[d] < 1e-6) throw std::runtime_error("FFD bounds must have positive extent");
    const auto& displacements = params.at("displacements");
    if (!displacements.is_array() || displacements.size() < 1 || displacements.size() > nodes) throw std::runtime_error("FFD displacements must contain 1 to lattice node count entries");
    for (const auto& item : displacements) {
      keys(item, {"i", "j", "k", "dMm"}); std::array<int, 3> index{};
      for (int d = 0; d < 3; ++d) { const char* name = d == 0 ? "i" : d == 1 ? "j" : "k"; if (!item.at(name).is_number_integer()) throw std::runtime_error("FFD displacement indices must be integers"); index[d] = item.at(name).get<int>(); if (index[d] < 0 || index[d] >= f.dims[d]) throw std::runtime_error("FFD displacement index is outside the lattice"); }
      if (f.displacements.count(index)) throw std::runtime_error("FFD displacement indices must be unique");
      f.displacements.emplace(index, vector3(item.at("dMm"), 100000, "dMm"));
    }
    return f;
  }
  throw std::runtime_error("kind must be bend, twist, taper, or ffd");
}

inline TopoDS_Shape scaleXYZ(const TopoDS_Shape& source, const std::array<double, 3>& scale) {
  gp_GTrsf transform;
  transform.SetValue(1, 1, scale[0]); transform.SetValue(2, 2, scale[1]); transform.SetValue(3, 3, scale[2]);
  BRepBuilderAPI_GTransform maker(source, transform, Standard_True);
  if (!maker.IsDone() || maker.Shape().IsNull()) throw std::runtime_error("OCCT affine scale did not complete");
  return maker.Shape();
}

// An axial cylinder has a straight generator. Mapping a degree-one control
// polygon bends it into chords and shrinks circular sections during twist.
// For a full axial sweep use the same C1 cubic interpolation on the cylinder
// and on its seam. At fixed height the field is affine in the section plane,
// so the original rational section weights and cap trims remain valid.
inline int cylinderSpans(const TopoDS_Shape& source, const Field& field) {
  if ((field.kind != "bend" && field.kind != "twist") || std::abs(field.angle) < 1e-12) return 0;
  const gp_Dir axis(field.axis == 0, field.axis == 1, field.axis == 2);
  bool cylinder = false;
  for (TopExp_Explorer ex(source, TopAbs_FACE); ex.More(); ex.Next()) {
    const BRepAdaptor_Surface support(TopoDS::Face(ex.Current()), true);
    if (support.GetType() == GeomAbs_Cylinder) {
      if (!support.Cylinder().Axis().Direction().IsParallel(axis, 1e-10)) return 0;
      cylinder = true;
    } else if (support.GetType() != GeomAbs_Plane ||
               !support.Plane().Axis().Direction().IsParallel(axis, 1e-10)) return 0;
  }
  if (!cylinder) return 0;
  for (TopExp_Explorer ex(source, TopAbs_VERTEX); ex.More(); ex.Next()) {
    const double height = toArray(BRep_Tool::Pnt(TopoDS::Vertex(ex.Current())))[field.axis];
    if (height < field.x0 - 1e-9 || height > field.x1 + 1e-9) return 0;
  }
  // At most two degrees per interval. The cubic Hermite position error
  // divided by the trajectory radius is at most (pi/90)^4 / 384.
  return static_cast<int>(std::ceil(std::abs(field.angle) * 90 / pi));
}

inline gp_Pnt axialPole(const Field& field, const gp_Pnt& start, const gp_Pnt& finish,
                        int spans, int index) {
  const int axis = field.axis, normal = (axis + 1) % 3, binormal = (axis + 2) % 3;
  auto point = toArray(start);
  const double step = (toArray(finish)[axis] - point[axis]) / spans;
  const int station = (index - 1) / 2;
  point[axis] += step * station;
  auto mapped = field.map(point);
  if (index == 1 || index == 2 * spans + 2) return from(mapped);
  // Double interior knots put the shared interpolation point exactly
  // halfway between its incoming and outgoing tangent control points.
  const double tangentStep = (index % 2 == 0 ? step : -step) / 3;
  const double rate = field.angle / (field.x1 - field.x0);
  if (field.kind == "bend") {
    const double angle = rate * (point[axis] - field.x0);
    const double distance = tangentStep * (1 - rate * (point[normal] - field.center[normal]));
    mapped[axis] += distance * std::cos(angle);
    mapped[normal] += distance * std::sin(angle);
  } else {
    const double u = mapped[normal] - field.center[normal];
    const double v = mapped[binormal] - field.center[binormal];
    mapped[axis] += tangentStep;
    mapped[normal] -= tangentStep * rate * v;
    mapped[binormal] += tangentStep * rate * u;
  }
  return from(mapped);
}

inline bool isGenerator(const gp_Pnt& a, const gp_Pnt& b, int axis) {
  const std::array<double, 3> delta{b.X()-a.X(), b.Y()-a.Y(), b.Z()-a.Z()};
  return std::abs(delta[axis]) > 1e-9 &&
         std::hypot(delta[(axis + 1) % 3], delta[(axis + 2) % 3]) <= 1e-9;
}

inline bool mapCylinderSurface(Geom_BSplineSurface& surface, const gp_Trsf& placement,
                               const Field& field, int spans) {
  if (surface.VDegree() != 1 || surface.NbVPoles() != 2 || surface.IsVPeriodic()) return false;
  for (int u = 1; u <= surface.NbUPoles(); ++u) {
    if (std::abs(surface.Weight(u, 1) - surface.Weight(u, 2)) > 1e-12 ||
        !isGenerator(surface.Pole(u, 1).Transformed(placement),
                     surface.Pole(u, 2).Transformed(placement), field.axis)) return false;
  }
  const auto inverse = placement.Inverted();
  const double first = surface.VKnot(1), last = surface.VKnot(2);
  surface.IncreaseDegree(surface.UDegree(), 3);
  for (int i = 1; i < spans; ++i) surface.InsertVKnot(first + (last - first) * i / spans, 2, 1e-12);
  if (surface.NbVPoles() != 2 * spans + 2 || surface.NbUPoles() > 500)
    throw std::runtime_error("Cannot represent the axial surface within its spline budget");
  for (int u = 1; u <= surface.NbUPoles(); ++u) {
    const auto start = surface.Pole(u, 1).Transformed(placement);
    const auto end = surface.Pole(u, surface.NbVPoles()).Transformed(placement);
    for (int v = 1; v <= surface.NbVPoles(); ++v)
      surface.SetPole(u, v, axialPole(field, start, end, spans, v).Transformed(inverse));
  }
  return true;
}

inline bool mapCylinderSeam(Geom_BSplineCurve& curve, const gp_Trsf& placement,
                            const Field& field, int spans) {
  if (curve.Degree() != 1 || curve.NbPoles() != 2 || curve.IsRational() || curve.IsPeriodic()) return false;
  const auto start = curve.Pole(1).Transformed(placement), end = curve.Pole(2).Transformed(placement);
  if (!isGenerator(start, end, field.axis)) return false;
  const auto inverse = placement.Inverted();
  const double first = curve.Knot(1), last = curve.Knot(2);
  curve.IncreaseDegree(3);
  for (int i = 1; i < spans; ++i) curve.InsertKnot(first + (last - first) * i / spans, 2, 1e-12);
  if (curve.NbPoles() != 2 * spans + 2) throw std::runtime_error("Cannot represent the axial seam");
  for (int i = 1; i <= curve.NbPoles(); ++i)
    curve.SetPole(i, axialPole(field, start, end, spans, i).Transformed(inverse));
  return true;
}

// For ruled walls aligned with the deformation axis the section map is
// affine at every station. Use one world-space polynomial for the wall and
// every trim, including oblique edges and seams. A twist uses a cubic
// Hermite rotation times a linear generator (degree four). A taper is the
// exact product of two linear functions. Insert both clamp planes explicitly.
struct SectionMap {
  const Field& field;
  std::vector<double> levels;
  int degree;
  explicit SectionMap(const Field& f) : field(f), degree(f.kind=="twist"?4:2) {}
  double height(const gp_Pnt& p) const { return toArray(p)[field.axis]; }

  bool prepare(const TopoDS_Shape& source) {
    if (field.kind!="twist" && field.kind!="taper") return false;
    const gp_Dir axis(field.axis==0, field.axis==1, field.axis==2);
    for (TopExp_Explorer it(source,TopAbs_FACE); it.More(); it.Next()) {
      const BRepAdaptor_Surface s(TopoDS::Face(it.Current()),true);
      if (s.GetType()==GeomAbs_Plane) {
        const auto frame=s.Plane().Position();
        if (std::abs(frame.XDirection().Dot(axis))>1e-10 &&
            std::abs(frame.YDirection().Dot(axis))>1e-10) return false;
      } else if (s.GetType()==GeomAbs_Cylinder) {
        if (!s.Cylinder().Axis().Direction().IsParallel(axis,1e-10)) return false;
      } else if (s.GetType()==GeomAbs_Cone) {
        if (!s.Cone().Axis().Direction().IsParallel(axis,1e-10)) return false;
      } else return false;
    }
    const int steps=degree==4?std::max(1,int(std::ceil(std::abs(field.angle)*60/pi))):1;
    for (int i=0;i<=steps;++i) levels.push_back(field.x0+(field.x1-field.x0)*i/steps);
    for (TopExp_Explorer it(source,TopAbs_VERTEX); it.More(); it.Next())
      levels.push_back(height(BRep_Tool::Pnt(TopoDS::Vertex(it.Current()))));
    std::sort(levels.begin(),levels.end());
    levels.erase(std::unique(levels.begin(),levels.end(),[](double a,double b){return std::abs(a-b)<1e-8;}),levels.end());
    return levels.size()<=110;
  }
  std::vector<double> cuts(double lo,double hi) const {
    std::vector<double> result{0};
    for (double z:levels) {
      const double t=(z-lo)/(hi-lo);
      if (t>1e-10 && t<1-1e-10 && std::min(std::abs(z-lo),std::abs(z-hi))>1e-8) result.push_back(t);
    }
    result.push_back(1);
    std::sort(result.begin(),result.end());
    return result;
  }

  // The control of the section transform at index j acts on a fixed point.
  // Along the section axis the coordinate is supplied by the generator.
  std::array<double,3> coefficient(std::array<double,3> p,double a,double b,int j) const {
    const int i=field.axis, u=(i+1)%3, v=(i+2)%3;
    const double h=p[i];
    p[i]=2*j<degree?a:b;
    auto q=field.map(p);
    q[i]=h;
    if (degree==4 && (j==1 || j==2) && (a+b)/2>field.x0 && (a+b)/2<field.x1) {
      const double dt=(b-a)*field.angle/((field.x1-field.x0)*3)*(j==1?1:-1);
      const double x=q[u]-field.center[u], y=q[v]-field.center[v];
      q[u]-=dt*y; q[v]+=dt*x;
    }
    return q;
  }
  template<typename Set>
  void controls(const gp_Pnt& start,const gp_Pnt& finish,const std::vector<double>& grid,Set set) const {
    const auto first=toArray(start),last=toArray(finish);
    auto at=[&](double t){
      auto p=first;
      for (int i=0;i<3;i++)p[i]+=(last[i]-first[i])*t;
      return p;
    };
    int n=1;
    for (size_t k=1;k<grid.size();k++){
      const auto a=at(grid[k-1]), b=at(grid[k]);
      const double h0=a[field.axis],h1=b[field.axis];
      for (int j=k==1?0:1;j<=degree;j++){
        auto p=coefficient(a,h0,h1,std::min(j,degree-1));
        const auto q=coefficient(b,h0,h1,std::max(j-1,0));
        for(int i=0;i<3;i++)p[i]+=(q[i]-p[i])*j/degree;
        set(n++,from(p));
      }
    }
  }

  bool surface(Geom_BSplineSurface& s,const gp_Trsf& tr) const {
    const int nu=s.NbUPoles(),nv=s.NbVPoles();
    const auto pole=[&](int u,int v){return s.Pole(u,v).Transformed(tr);};
    const double a=height(pole(1,1)), b=height(pole(nu,nv));
    if (std::abs(a-b)<1e-9) return false;
    const bool alongU=std::abs(height(pole(nu,1))-a)>1e-9;
    if (alongU?(nu!=2||s.UDegree()!=1||s.IsUPeriodic()):(nv!=2||s.VDegree()!=1||s.IsVPeriodic())) return false;
    const int across=alongU?nv:nu;
    for (int i=1;i<=across;i++) {
      if (std::abs(height(alongU?pole(1,i):pole(i,1))-a)>1e-8 ||
          std::abs(height(alongU?pole(2,i):pole(i,2))-b)>1e-8 ||
          std::abs(alongU?s.Weight(1,i)-s.Weight(2,i):s.Weight(i,1)-s.Weight(i,2))>1e-12) return false;
    }
    const auto grid=cuts(a,b);
    const auto inverse=tr.Inverted();
    const double lo=alongU?s.UKnot(1):s.VKnot(1),hi=alongU?s.UKnot(2):s.VKnot(2);
    if(across>500)throw std::runtime_error("Axial section exceeds the spline budget");
    s.IncreaseDegree(alongU?degree:s.UDegree(),alongU?s.VDegree():degree);
    for (size_t i=1;i+1<grid.size();i++) {
      const double t=lo+(hi-lo)*grid[i];
      if(alongU)s.InsertUKnot(t,degree,1e-12);
      else s.InsertVKnot(t,degree,1e-12);
    }
    const int count=alongU?s.NbUPoles():s.NbVPoles();
    if(count!=int(grid.size()-1)*degree+1)throw std::runtime_error("Invalid section grid on ruled wall");
    for(int i=1;i<=across;i++){
      const auto start=alongU?pole(1,i):pole(i,1),finish=alongU?pole(count,i):pole(i,count);
      controls(start,finish,grid,[&](int n,const gp_Pnt& p){s.SetPole(alongU?n:i,alongU?i:n,p.Transformed(inverse));});
    }
    return true;
  }
  bool edge(Geom_BSplineCurve& c,const gp_Trsf& tr) const {
    if(c.Degree()!=1||c.NbPoles()!=2||c.IsRational()||c.IsPeriodic())return false;
    const auto a=c.Pole(1).Transformed(tr),b=c.Pole(2).Transformed(tr);
    if(std::abs(height(a)-height(b))<1e-9)return false;
    const auto grid=cuts(height(a),height(b));
    const double lo=c.Knot(1),hi=c.Knot(2);
    const auto inverse=tr.Inverted();
    c.IncreaseDegree(degree);
    for(size_t i=1;i+1<grid.size();i++)c.InsertKnot(lo+(hi-lo)*grid[i],degree,1e-12);
    if(c.NbPoles()!=int(grid.size()-1)*degree+1)throw std::runtime_error("Invalid section grid on trim");
    controls(a,b,grid,[&](int n,const gp_Pnt& p){c.SetPole(n,p.Transformed(inverse));});
    return true;
  }
};

inline void refine(Geom_BSplineCurve& curve, int divisions) {
  std::vector<std::pair<double, double>> spans;
  for (int i = 1; i < curve.NbKnots(); ++i) { const double a = curve.Knot(i), b = curve.Knot(i + 1); if (b - a > 1e-12) spans.emplace_back(a, b); }
  if (curve.NbPoles() + spans.size() * (divisions - 1) > 50000)
    throw std::runtime_error("NURBS refinement exceeds the bounded trim-curve control-point budget; source was preserved");
  for (const auto& span : spans) for (int part = 1; part < divisions; ++part) curve.InsertKnot(span.first + (span.second - span.first) * part / divisions, 1, 1e-12, Standard_True);
}

// Bending is affine on every plane normal to the spine. Keep a common
// grid on all varying directions, including both sides of a rounded seam.
struct BendSpan {
  double axial = 0;
  void include(const gp_Pnt& a, const gp_Pnt& b, int axis) {
    axial = std::max(axial, std::abs(toArray(a)[axis] - toArray(b)[axis]));
  }
  int divisions(int limit) const { return axial < 1e-12 ? 1 : limit; }
};

inline void refine(Geom_BSplineSurface& surface, int uCount, int vCount) {
  std::vector<std::pair<double, double>> uSpans, vSpans;
  for (int i = 1; i < surface.NbUKnots(); ++i) { const double a = surface.UKnot(i), b = surface.UKnot(i + 1); if (b - a > 1e-12) uSpans.emplace_back(a, b); }
  for (int i = 1; i < surface.NbVKnots(); ++i) { const double a = surface.VKnot(i), b = surface.VKnot(i + 1); if (b - a > 1e-12) vSpans.emplace_back(a, b); }
  if (surface.NbUPoles() + uSpans.size() * (uCount - 1) > 500 ||
      surface.NbVPoles() + vSpans.size() * (vCount - 1) > 500)
    throw std::runtime_error("NURBS refinement exceeds the bounded per-face control-point budget; source was preserved");
  for (const auto& span : uSpans) for (int part = 1; part < uCount; ++part) surface.InsertUKnot(span.first + (span.second - span.first) * part / uCount, 1, 1e-12, Standard_True);
  for (const auto& span : vSpans) for (int part = 1; part < vCount; ++part) surface.InsertVKnot(span.first + (span.second - span.first) * part / vCount, 1, 1e-12, Standard_True);
}

inline TopoDS_Shape ellipsoidFromUnitSphere(const TopoDS_Shape& source, const std::array<double, 3>& radii) {
  TopoDS_Face onlyFace; int count = 0;
  for (TopExp_Explorer ex(source, TopAbs_FACE); ex.More(); ex.Next()) { onlyFace = TopoDS::Face(ex.Current()); ++count; }
  if (count != 1) throw std::runtime_error("ellipsoid requires one untrimmed unit-sphere source body");
  TopLoc_Location location; const Handle(Geom_Surface)& surface = BRep_Tool::Surface(onlyFace, location);
  const auto sphere = Handle(Geom_SphericalSurface)::DownCast(surface);
  if (sphere.IsNull() || std::abs(sphere->Radius() - 1.0) > 1e-8 || sphere->Location().Distance(gp_Pnt(0, 0, 0)) > 1e-8 || !location.IsIdentity())
    throw std::runtime_error("ellipsoid source must be an unplaced analytic unit sphere centered at world origin");
  return scaleXYZ(source, radii);
}

struct TrimResidual : std::runtime_error { using std::runtime_error::runtime_error; };

// Transverse bending leaves the cylinder ends in their respective planes.
// Express the actual bent rational rim in an affine chart of the end plane.
// This avoids fitting a second spline through the entry/exit of the bend.
inline bool transverseCylinder(const TopoDS_Shape& source, const Field& field) {
  if (field.kind != "bend") return false;
  const int binormal = (field.axis + 2) % 3;
  const gp_Dir axis(binormal == 0, binormal == 1, binormal == 2);
  int sides=0, caps=0;
  for (TopExp_Explorer ex(source, TopAbs_FACE); ex.More(); ex.Next()) {
    BRepAdaptor_Surface s(TopoDS::Face(ex.Current()),true);
    if (s.GetType()==GeomAbs_Cylinder && s.Cylinder().Axis().Direction().IsParallel(axis,1e-10)) ++sides;
    else if (s.GetType()==GeomAbs_Plane && s.Plane().Axis().Direction().IsParallel(axis,1e-10)) ++caps;
    else return false;
  }
  return sides==1 && caps==2;
}

inline bool keepEndPlane(Geom_BSplineSurface& s, const gp_Trsf& placement, const Field& field) {
  if (s.NbUPoles()!=2 || s.NbVPoles()!=2 || s.IsURational() || s.IsVRational()) return false;
  const auto origin=s.Pole(1,1);
  const gp_Vec u(origin,s.Pole(2,1)), v(origin,s.Pole(1,2));
  if (u.Magnitude()<1e-9 || v.Magnitude()<1e-9 ||
      std::abs(u.Dot(v))>1e-10*u.Magnitude()*v.Magnitude()) return false;
  const auto center=origin.Translated((u+v)*0.5);
  const auto mapped=from(field.map(toArray(center.Transformed(placement)))).Transformed(placement.Inverted());
  const double span=2*(u.Magnitude()+v.Magnitude());
  for(int i=1;i<=2;++i) for(int j=1;j<=2;++j)
    s.SetPole(i,j,mapped.Translated(u.Normalized()*((i==1?-1:1)*span)+v.Normalized()*((j==1?-1:1)*span)));
  return true;
}

inline Handle(Geom2d_Curve) rebuildMappedPcurve(const Handle(Geom_Curve)& edgeCurve,
                                                const Handle(Geom2d_Curve)& sourcePcurve,
                                                const Handle(Geom_BSplineSurface)& surface,
                                                double first, double last,
                                                double& maxResidual,
                                                bool& reusedSource,
                                                int fitSegments,
                                                const std::string& context, bool affineCap) {
  if (edgeCurve.IsNull() || sourcePcurve.IsNull() || surface.IsNull() || !(last > first))
    throw std::runtime_error("Cannot rebuild a mapped trim without bounded source curves; source was preserved");
  const int verifySegments = fitSegments * 4;
  auto measureResidual = [&](const Handle(Geom2d_Curve)& pcurve) {
    double residual = 0;
    for (int i = 0; i <= verifySegments; ++i) {
      const double parameter = first + (last - first) * i / verifySegments;
      const gp_Pnt2d uv = pcurve->Value(parameter);
      const double distance = surface->Value(uv.X(), uv.Y()).Distance(edgeCurve->Value(parameter));
      if (!std::isfinite(distance)) return std::numeric_limits<double>::infinity();
      residual = std::max(residual, distance);
    }
    return residual;
  };
  if (affineCap) {
    const auto c=Handle(Geom_BSplineCurve)::DownCast(edgeCurve);
    if (c.IsNull()) throw std::runtime_error("Missing cylinder rim spline");
    const auto origin=surface->Pole(1,1);
    const gp_Vec u(origin,surface->Pole(2,1)), v(origin,surface->Pole(1,2));
    TColgp_Array1OfPnt2d poles(1,c->NbPoles());
    TColStd_Array1OfReal weights(1,c->NbPoles());
    for(int i=1;i<=c->NbPoles();++i) {
      const gp_Vec p(origin,c->Pole(i));
      poles.SetValue(i,gp_Pnt2d(surface->UKnot(1)+(surface->UKnot(2)-surface->UKnot(1))*p.Dot(u)/u.SquareMagnitude(),
                              surface->VKnot(1)+(surface->VKnot(2)-surface->VKnot(1))*p.Dot(v)/v.SquareMagnitude()));
      weights.SetValue(i,c->Weight(i));
    }
    Handle(Geom2d_Curve) rim = new Geom2d_BSplineCurve(poles,weights,c->Knots(),c->Multiplicities(),c->Degree(),c->IsPeriodic());
    maxResidual=measureResidual(rim);
    if (!(maxResidual<=1e-4)) throw TrimResidual(context+" stage=verify-residual mapped cap exceeds tolerance");
    return rim;
  }
  const int pointCount = fitSegments + 1;
  auto points = new TColgp_HArray1OfPnt2d(1, pointCount);
  auto parameters = new TColStd_HArray1OfReal(1, pointCount);
  auto projectNearBranch = [&](double parameter) {
    const gp_Pnt point = edgeCurve->Value(parameter);
    const gp_Pnt2d anchor = sourcePcurve->Value(parameter);
    GeomAPI_ProjectPointOnSurf projection(point, surface, 1e-8);
    if (projection.NbPoints() == 0) throw std::runtime_error("Mapped trim sample has no bounded surface projection; source was preserved");
    double selectedU = 0, selectedV = 0, best = std::numeric_limits<double>::infinity();
    const bool periodicU = surface->IsUPeriodic(), periodicV = surface->IsVPeriodic();
    const double periodU = periodicU ? surface->UPeriod() : 0, periodV = periodicV ? surface->VPeriod() : 0;
    for (int i = 1; i <= projection.NbPoints(); ++i) {
      double u = 0, v = 0; projection.Parameters(i, u, v);
      if (periodicU) u += std::round((anchor.X() - u) / periodU) * periodU;
      if (periodicV) v += std::round((anchor.Y() - v) / periodV) * periodV;
      const double branchDistance = std::hypot(u - anchor.X(), v - anchor.Y());
      if (branchDistance < best) { best = branchDistance; selectedU = u; selectedV = v; }
    }
    return gp_Pnt2d(selectedU, selectedV);
  };
  bool repeatedUv = false; int repeatedPairs = 0;
  std::string stage = "verify-source-pcurve";
  double sourceResidual = std::numeric_limits<double>::infinity();
  try {
    // Affine sections can retain the original UV curve, including a complete
    // rational circle. Re-fitting it can introduce a boundary gap.
    sourceResidual = measureResidual(sourcePcurve);
    if (sourceResidual <= 1e-7 || (fitSegments > 64 && sourceResidual <= 1e-4)) {
      maxResidual = sourceResidual;
      reusedSource = true;
      return sourcePcurve;
    }
    stage = "project-samples";
    for (int i = 0; i < pointCount; ++i) {
      const double parameter = first + (last - first) * i / fitSegments;
      parameters->SetValue(i + 1, parameter);
      const gp_Pnt2d uv = projectNearBranch(parameter);
      for (int previous = 0; previous < i; ++previous) {
        if (uv.Distance(points->Value(previous + 1)) <= 1e-12) { repeatedUv = true; ++repeatedPairs; break; }
      }
      points->SetValue(i + 1, uv);
    }
    stage = "interpolate";
    Geom2dAPI_Interpolate fit(points, parameters, Standard_False, 1e-12);
    fit.Perform();
    if (!fit.IsDone()) throw std::runtime_error("Mapped trim interpolation did not converge");
    const Handle(Geom2d_Curve) pcurve = fit.Curve();
    stage = "verify-residual";
    maxResidual = measureResidual(pcurve);
    if (!std::isfinite(maxResidual) || maxResidual > 1e-4) {
      std::ostringstream residual;
      residual << std::setprecision(17) << maxResidual << " sourceResidualMm=" << sourceResidual;
      throw TrimResidual(context + " stage=" + stage + " mapped trim exceeds 0.0001 mm; maxResidualMm=" + residual.str());
    }
    return pcurve;
  } catch (const TrimResidual&) {
    throw;
  } catch (const Standard_Failure& error) {
    const char* message = error.GetMessageString();
    throw std::runtime_error(context + " stage=" + stage + " first=" + std::to_string(first) +
      " last=" + std::to_string(last) + " samplePoints=" + std::to_string(pointCount) +
      " repeatedUv=" + (repeatedUv ? "true" : "false") + " repeatedPairs=" +
      std::to_string(repeatedPairs) + " Standard_Failure=" + (message ? message : "<empty>"));
  } catch (const std::exception& error) {
    throw std::runtime_error(context + " stage=" + stage + " first=" + std::to_string(first) +
      " last=" + std::to_string(last) + " samplePoints=" + std::to_string(pointCount) +
      " repeatedUv=" + (repeatedUv ? "true" : "false") + " repeatedPairs=" +
      std::to_string(repeatedPairs) + " error=" + error.what());
  }
}

struct ControlEnvelope {
  std::array<double,3> min{INFINITY, INFINITY, INFINITY}, max{-INFINITY, -INFINITY, -INFINITY};
  size_t count = 0;
  void include(const gp_Pnt& world) {
    const auto point = toArray(world);
    for (size_t i = 0; i < 3; ++i) {
      if (!std::isfinite(point[i])) throw std::runtime_error("Non-finite world control point");
      min[i] = std::min(min[i], point[i]); max[i] = std::max(max[i], point[i]);
    }
    ++count;
  }
};

inline bool hasRoundedPrismWalls(const TopoDS_Shape& source) {
  constexpr double angleTolerance = 1e-8;
  gp_Dir axis(0, 0, 1);
  int walls = 0;
  std::vector<gp_Dir> planeNormals;
  for (TopExp_Explorer it(source, TopAbs_FACE); it.More(); it.Next()) {
    const BRepAdaptor_Surface surface(TopoDS::Face(it.Current()), true);
    if (surface.GetType() == GeomAbs_Plane) {
      planeNormals.push_back(surface.Plane().Axis().Direction());
    } else if (surface.GetType() == GeomAbs_Cylinder) {
      const auto direction = surface.Cylinder().Axis().Direction();
      if (!walls) axis = direction;
      else if (!axis.IsParallel(direction, angleTolerance)) return false;
      ++walls;
    } else return false;
  }
  if (walls < 2) return false;
  int caps = 0;
  for (const auto& normal : planeNormals) {
    if (axis.IsParallel(normal, angleTolerance)) ++caps;
    else if (!axis.IsNormal(normal, angleTolerance)) return false;
  }
  return caps == 2;
}

inline TopoDS_Shape mapNurbs(const TopoDS_Shape& source, const Field& field, json& detail, bool refineTrim = false, ControlEnvelope* envelope = nullptr) {
  BRepBuilderAPI_NurbsConvert convert(source, Standard_True);
  if (!convert.IsDone() || convert.Shape().IsNull()) throw std::runtime_error("OCCT could not convert the source to NURBS");
  BRepBuilderAPI_Copy copy(convert.Shape(), Standard_True, Standard_False);
  if (!copy.IsDone() || copy.Shape().IsNull()) throw std::runtime_error("OCCT could not isolate a NURBS source copy");
  TopoDS_Shape result = copy.Shape(); BRep_Builder builder;
  TopTools_IndexedMapOfShape faces, edges, vertices;
  TopExp::MapShapes(result, TopAbs_FACE, faces); TopExp::MapShapes(result, TopAbs_EDGE, edges); TopExp::MapShapes(result, TopAbs_VERTEX, vertices);
  struct SourcePcurve { Handle(Geom2d_Curve) curve; double first = 0, last = 0; int representation = 0; };
  std::map<std::pair<int, int>, std::vector<SourcePcurve>> sourcePcurves;
  bool curvedBendingTrim = false;
  for (int faceIndex = 1; faceIndex <= faces.Extent(); ++faceIndex) {
    const auto face = TopoDS::Face(faces(faceIndex)); TopLoc_Location faceLocation;
    const auto faceSurface = BRep_Tool::Surface(face, faceLocation);
    for (TopExp_Explorer ex(face, TopAbs_EDGE); ex.More(); ex.Next()) {
      const auto edge = TopoDS::Edge(ex.Current()); const int edgeIndex = edges.FindIndex(edge);
      const std::string context = "face=" + std::to_string(faceIndex) + " edge=" + std::to_string(edgeIndex) + " stage=bind-source-pcurve";
      if (edgeIndex <= 0) throw std::runtime_error(context + " edge is absent from the mapped edge index");
      // A seam occurs twice in its face's wire. Its two pcurves belong to
      // the same edge/face pair and must be collected just once.
      const auto [entry, inserted] = sourcePcurves.try_emplace({faceIndex, edgeIndex});
      if (!inserted) continue;
      auto& branches = entry->second;
      for (int representation = 1; representation <= 256; ++representation) {
        Handle(Geom2d_Curve) curve; Handle(Geom_Surface) surface; TopLoc_Location location; double first = 0, last = 0;
        try { BRep_Tool::CurveOnSurface(edge, curve, surface, location, first, last, representation); }
        catch (const Standard_Failure& error) {
          const char* message = error.GetMessageString();
          throw std::runtime_error(context + " representation=" + std::to_string(representation) +
            " Standard_Failure=" + (message ? message : "<empty>"));
        }
        if (curve.IsNull() || surface.IsNull()) break;
        if (surface == faceSurface && location.IsEqual(faceLocation)) {
          branches.push_back({curve, first, last, representation});
          if (field.kind == "bend" && !curvedBendingTrim && !BRep_Tool::Degenerated(edge)) {
            const auto start = curve->Value(first);
            double uSpan = 0, vSpan = 0, axialSpan = 0;
            const double axial = toArray(surface->Value(start.X(), start.Y()).Transformed(location.Transformation()))[field.axis];
            for (int i = 1; i <= 8; ++i) {
              const auto uv = curve->Value(first + (last - first) * i / 8.0);
              uSpan = std::max(uSpan, std::abs(uv.X() - start.X()));
              vSpan = std::max(vSpan, std::abs(uv.Y() - start.Y()));
              const auto world = surface->Value(uv.X(), uv.Y()).Transformed(location.Transformation());
              axialSpan = std::max(axialSpan, std::abs(toArray(world)[field.axis] - axial));
            }
            curvedBendingTrim = uSpan > 1e-7 && vSpan > 1e-7 && axialSpan > 1e-7;
          }
        }
      }
      const int expected = BRep_Tool::IsClosed(edge, face) ? 2 : 1;
      if (static_cast<int>(branches.size()) != expected)
        throw std::runtime_error(context + " expectedFaceRepresentations=" + std::to_string(expected) +
          " matchedFaceRepresentations=" + std::to_string(branches.size()));
    }
  }
  // Independently mapped surfaces and 3D trimming curves must meet the same
  // edge tolerance. Curves sweeping across both face parameters need tighter
  // subdivision, and strong twist needs bounded angular increments.
  // A sloping trim on a drafted wall can cross the surface knot grid even
  // for a small twist. Retry a measured miss with finer axial spans. At a
  // fixed station a twist is rigid, so transverse spans need no subdivision.
  // Capped cylinders and rounded prisms may need additional rim resolution.
  // Retry only after a measured trim failure, preserving successful FFD results.
  bool ffdCylinder = false;
  if (field.kind == "ffd" && faces.Extent() == 3) {
    int walls = 0, caps = 0;
    for (TopExp_Explorer ex(source, TopAbs_FACE); ex.More(); ex.Next()) {
      const auto type = BRepAdaptor_Surface(TopoDS::Face(ex.Current()), true).GetType();
      walls += type == GeomAbs_Cylinder;
      caps += type == GeomAbs_Plane;
    }
    ffdCylinder = walls == 1 && caps == 2;
  }
  const bool canRefineFfdRim = field.kind == "ffd" && (ffdCylinder || hasRoundedPrismWalls(source));
  // 64 is a multiple of the original 4: knot insertion keeps all refined
  // poles inside the queried control hull (positive rational weights).
  const bool refineTwist = refineTrim && field.kind == "twist";
  const int divisions = curvedBendingTrim ? (refineTrim ? 144 : 32) : field.kind == "twist" ?
    std::max(refineTwist ? 64 : 4, static_cast<int>(std::ceil(std::abs(field.angle) / (pi / 20)))) : (canRefineFfdRim && refineTrim ? 64 : 4);
  const int fitSegments = refineTrim ? 192 : 64;
  const int axialSpans = cylinderSpans(source, field);
  SectionMap sectionMap(field);
  const bool sharedSections=!axialSpans&&sectionMap.prepare(source);
  const bool transverse = transverseCylinder(source,field);
  std::set<int> affineCaps;
  int faceCount = 0, edgeCount = 0, poleCount = 0;
  for (int n = 1; n <= faces.Extent(); ++n) {
    const auto face = TopoDS::Face(faces(n)); TopLoc_Location location; const auto base = BRep_Tool::Surface(face, location);
    auto surface = Handle(Geom_BSplineSurface)::DownCast(base);
    if (surface.IsNull()) throw std::runtime_error("NURBS conversion left a non-B-spline trimmed face; source was preserved");
    surface = Handle(Geom_BSplineSurface)::DownCast(surface->Copy()); const auto inverse = location.Transformation().Inverted();
    if (transverse && keepEndPlane(*surface,location.Transformation(),field)) {
      affineCaps.insert(n);
      builder.UpdateFace(face,surface,location,BRep_Tool::Tolerance(face));
      ++faceCount;
      continue;
    }
    if ((sharedSections&&sectionMap.surface(*surface,location.Transformation())) ||
        (axialSpans && mapCylinderSurface(*surface, location.Transformation(), field, axialSpans))) {
      poleCount += surface->NbUPoles() * surface->NbVPoles();
      builder.UpdateFace(face, surface, location, BRep_Tool::Tolerance(face));
      ++faceCount;
      continue;
    }
    int uCount = divisions, vCount = divisions;
    if (curvedBendingTrim || refineTwist) {
      BendSpan alongU, alongV;
      auto pole = [&](int u, int v) { return surface->Pole(u,v).Transformed(location.Transformation()); };
      for (int u=1; u<=surface->NbUPoles(); ++u) for (int v=1; v<=surface->NbVPoles(); ++v) {
        if (u>1) alongU.include(pole(u-1,v), pole(u,v), field.axis);
        if (v>1) alongV.include(pole(u,v-1), pole(u,v), field.axis);
      }
      uCount = alongU.divisions(divisions);
      vCount = alongV.divisions(divisions);
    }
    refine(*surface, uCount, vCount);
    if (surface->NbUPoles() > 500 || surface->NbVPoles() > 500 || surface->NbUPoles() * surface->NbVPoles() > 250000)
      throw std::runtime_error("NURBS refinement exceeds the bounded per-face control-point budget; source was preserved");
    for (int u = 1; u <= surface->NbUPoles(); ++u) for (int v = 1; v <= surface->NbVPoles(); ++v) {
      gp_Pnt world = surface->Pole(u, v).Transformed(location.Transformation()); if (envelope) { envelope->include(world); continue; } world = from(field.map(toArray(world))); surface->SetPole(u, v, world.Transformed(inverse)); ++poleCount;
    }
    if (!envelope) builder.UpdateFace(face, surface, location, BRep_Tool::Tolerance(face)); ++faceCount;
  }
  for (int n = 1; n <= edges.Extent(); ++n) {
    const auto edge = TopoDS::Edge(edges(n)); TopLoc_Location location; double first = 0, last = 0; const auto base = BRep_Tool::Curve(edge, location, first, last);
    if (base.IsNull()) continue;
    auto curve = Handle(Geom_BSplineCurve)::DownCast(base);
    if (curve.IsNull()) throw std::runtime_error("NURBS conversion left a non-B-spline trim edge; source was preserved");
    curve = Handle(Geom_BSplineCurve)::DownCast(curve->Copy()); const auto inverse = location.Transformation().Inverted();
    if ((sharedSections&&sectionMap.edge(*curve,location.Transformation())) ||
        (axialSpans && mapCylinderSeam(*curve, location.Transformation(), field, axialSpans))) {
      poleCount += curve->NbPoles();
      builder.UpdateEdge(edge, curve, location, BRep_Tool::Tolerance(edge));
      ++edgeCount;
      continue;
    }
    int count = divisions;
    if (curvedBendingTrim || refineTwist) {
      BendSpan span;
      for (int i=2; i<=curve->NbPoles(); ++i)
        span.include(curve->Pole(i-1).Transformed(location.Transformation()),curve->Pole(i).Transformed(location.Transformation()),field.axis);
      count = span.divisions(divisions);
    }
    refine(*curve, count);
    if (curve->NbPoles() > 50000) throw std::runtime_error("NURBS refinement exceeds the bounded trim-curve control-point budget; source was preserved");
    for (int i = 1; i <= curve->NbPoles(); ++i) { gp_Pnt world = curve->Pole(i).Transformed(location.Transformation()); if (envelope) { envelope->include(world); continue; } world = from(field.map(toArray(world))); curve->SetPole(i, world.Transformed(inverse)); ++poleCount; }
    if (!envelope) builder.UpdateEdge(edge, curve, location, BRep_Tool::Tolerance(edge)); ++edgeCount;
  }
  for (int n = 1; n <= vertices.Extent(); ++n) {
    const auto vertex = TopoDS::Vertex(vertices(n)); const TopLoc_Location location = vertex.Location(); const auto inverse = location.Transformation().Inverted();
    gp_Pnt world = BRep_Tool::Pnt(vertex); if (envelope) { envelope->include(world); continue; } world = from(field.map(toArray(world))); builder.UpdateVertex(vertex, world.Transformed(inverse), BRep_Tool::Tolerance(vertex));
  }
  if (envelope) return {};
  int trimsReprojected = 0, trimsReused = 0, degenerateTrims = 0;
  double maxTrimResidual = 0;
  for (int n = 1; n <= faces.Extent(); ++n) {
    const auto face = TopoDS::Face(faces(n)); TopLoc_Location faceLocation; const auto surface = BRep_Tool::Surface(face, faceLocation);
    std::set<int> processedEdges;
    for (TopExp_Explorer ex(face, TopAbs_EDGE); ex.More(); ex.Next()) {
      const auto edge = TopoDS::Edge(ex.Current());
      const int edgeIndex = edges.FindIndex(edge);
      if (!processedEdges.insert(edgeIndex).second) continue;
      const auto sourceBranches = sourcePcurves.find({n, edgeIndex});
      if (sourceBranches == sourcePcurves.end())
        throw std::runtime_error("face=" + std::to_string(n) + " edge=" + std::to_string(edgeIndex) +
          " stage=bind-source-pcurve missing cached source branches");
      // The face now owns a different support surface. Its pcurve branches
      // have not been attached yet, so query the seam topology saved above.
      const int branchCount = static_cast<int>(sourceBranches->second.size());
      TopLoc_Location edgeLocation; double first = 0, last = 0; const auto curve = BRep_Tool::Curve(edge, edgeLocation, first, last);
      if (BRep_Tool::Degenerated(edge)) {
        // A sphere's pole or a cone's apex is a point in 3D but has a real
        // boundary in UV. Reattach its UV branch after verifying collapse.
        const auto vertex = TopExp::FirstVertex(edge);
        if (vertex.IsNull() || branchCount != 1) throw std::runtime_error("Invalid degenerate trim topology; source was preserved");
        const auto& branch = sourceBranches->second[0];
        const auto pole = BRep_Tool::Pnt(vertex).Transformed(faceLocation.Transformation().Inverted());
        for (int i = 0; i <= 256; ++i) {
          const auto uv = branch.curve->Value(branch.first + (branch.last - branch.first) * i / 256.0);
          const double residual = surface->Value(uv.X(), uv.Y()).Distance(pole);
          if (!std::isfinite(residual) || residual > 1e-7) throw std::runtime_error("Deformed pole trim did not collapse to its mapped vertex; source was preserved");
          maxTrimResidual = std::max(maxTrimResidual, residual);
        }
        builder.UpdateEdge(edge, branch.curve, face, BRep_Tool::Tolerance(edge));
        builder.Range(edge, face, branch.first, branch.last);
        ++degenerateTrims;
        continue;
      }
      if (curve.IsNull()) throw std::runtime_error("A trimmed boundary has no 3D curve for pcurve reconstruction; source was preserved");
      Handle(Geom_Curve) inFaceFrame = Handle(Geom_Curve)::DownCast(curve->Transformed(edgeLocation.Transformation()));
      inFaceFrame = Handle(Geom_Curve)::DownCast(inFaceFrame->Transformed(faceLocation.Transformation().Inverted()));
      if (inFaceFrame.IsNull()) throw std::runtime_error("Could not express a deformed trim in its face coordinate system; source was preserved");
      Handle(Geom2d_Curve) rebuilt[2];
      double pairResidual = 0;
      for (int branch = 0; branch < branchCount; ++branch) {
        const auto& sourceBranch = sourceBranches->second[branch];
        const std::string context = "face=" + std::to_string(n) + " edge=" +
          std::to_string(edgeIndex) + " branch=" + std::to_string(branch + 1) +
          " representation=" + std::to_string(sourceBranch.representation);
        if (std::abs(sourceBranch.first - first) > 1e-9 || std::abs(sourceBranch.last - last) > 1e-9)
          throw std::runtime_error(context + " parameter range differs from the mapped edge");
        double branchResidual = 0;
        bool reusedSource = false;
        try {
          rebuilt[branch] = rebuildMappedPcurve(inFaceFrame, sourceBranch.curve, Handle(Geom_BSplineSurface)::DownCast(surface), first, last, branchResidual, reusedSource, fitSegments, context,affineCaps.count(n)!=0);
        } catch (const TrimResidual& error) {
          if (curvedBendingTrim || field.kind == "twist" || canRefineFfdRim) throw;
          throw std::runtime_error(error.what());
        }
        if (reusedSource) ++trimsReused;
        else ++trimsReprojected;
        pairResidual = std::max(pairResidual, branchResidual);
      }
      maxTrimResidual = std::max(maxTrimResidual, pairResidual);
      // Record the measured error on the copied BRep. OCCT checks trim
      // consistency against these entity tolerances, independently of our
      // 0.0001 mm geometric gate. Preserve the vertex >= edge invariant.
      const double certifiedTolerance = std::min(1e-4, pairResidual * 1.001 + 1e-8);
      const double trimTolerance = std::max({1e-7, BRep_Tool::Tolerance(edge), certifiedTolerance});
      if (branchCount == 2) builder.UpdateEdge(edge, rebuilt[0], rebuilt[1], face, trimTolerance);
      else builder.UpdateEdge(edge, rebuilt[0], face, trimTolerance);
      if (certifiedTolerance > 1e-7) for (TopExp_Explorer ends(edge, TopAbs_VERTEX); ends.More(); ends.Next()) {
        const auto vertex = TopoDS::Vertex(ends.Current());
        if (BRep_Tool::Tolerance(vertex) < trimTolerance) builder.UpdateVertex(vertex, trimTolerance);
      }
    }
  }
  detail = {{"conversion", "BRepBuilderAPI_NurbsConvert"}, {"facesMapped", faceCount}, {"edgesMapped", edgeCount}, {"controlPointsMapped", poleCount}, {"refinementDivisions", divisions}, {"trimCurvesReprojected", trimsReprojected}, {"trimCurvesReused", trimsReused}, {"degenerateTrimsRetained", degenerateTrims}, {"trimToleranceMm", 0.0001}, {"maxTrimResidualMm", maxTrimResidual}, {"trimTopology", "all-associated-pcurves-rebuilt"}};
  if (axialSpans) detail["axialCubicSpans"] = axialSpans;
  return result;
}

inline json controlEnvelope(const TopoDS_Shape& source) {
  Field field;
  field.kind = "ffd";
  ControlEnvelope envelope;
  json unused;
  mapNurbs(source, field, unused, false, &envelope);
  if (!envelope.count) throw std::runtime_error("NURBS source has no map inputs");
  const auto min = envelope.min, max = envelope.max;
  for (size_t i = 0; i < 3; ++i) {
    const double margin = std::max(1e-9, 32 * std::numeric_limits<double>::epsilon() * std::max(std::abs(min[i]), std::abs(max[i])));
    envelope.min[i] -= margin; envelope.max[i] += margin;
  }
  return {{"boundsMm",{envelope.min,envelope.max}},{"rawBoundsMm",{min,max}},{"pointCount",envelope.count},{"frame","world"}};
}


inline double signedVolume(const TopoDS_Shape& shape) {
  GProp_GProps properties;
  const double error = BRepGProp::VolumePropertiesGK(shape, properties, 1e-9, true, true, false, false, false);
  if (!std::isfinite(error) || error < 0 || !std::isfinite(properties.Mass()))
    throw std::runtime_error("Could not integrate deformed BRep volume; source was preserved");
  return properties.Mass();
}

inline double volume(const TopoDS_Shape& shape) { return std::abs(signedVolume(shape)); }

inline std::array<std::array<double, 3>, 2> bounds(const TopoDS_Shape& shape) {
  Bnd_Box box; BRepBndLib::AddOptimal(shape, box, Standard_False, Standard_False);
  double x0, y0, z0, x1, y1, z1; box.Get(x0, y0, z0, x1, y1, z1);
  return {{{x0, y0, z0}, {x1, y1, z1}}};
}

inline TopoDS_Shape run(const TopoDS_Shape& source, const json& params, const json& operation,
                        double before, json& detail) {
  const std::string mode = params.at("kind").get<std::string>();
  if (mode == "scaleXYZ") {
    keys(params, {"kind", "scaleXYZ"}); const auto scale = vector3(params.at("scaleXYZ"), 1000, "scaleXYZ");
    for (double factor : scale) if (factor <= 0) throw std::runtime_error("scaleXYZ factors must be positive to preserve solid orientation");
    const auto result = scaleXYZ(source, scale);
    // Compare adaptive measurements on both sides. The default quadrature
    // can differ after analytic surfaces become rational splines.
    const double expected = before * scale[0] * scale[1] * scale[2];
    const double measured = volume(result), error = std::abs(measured - expected) / expected;
    if (!std::isfinite(measured) || measured <= 0 || error > 1e-6) throw std::runtime_error("scaleXYZ volume differs from its affine determinant by more than 1 ppm; source was preserved");
    detail = {{"kind", mode}, {"method", "gp_GTrsf+BRepBuilderAPI_GTransform"}, {"expectedVolumeMm3", expected}, {"measuredVolumeMm3", measured}, {"relativeVolumeError", error}, {"analyticFacesMayBecomeBSplines", true}};
    return result;
  }
  if (mode == "ellipsoid") {
    keys(params, {"kind", "radiiMm"}); const auto radii = vector3(params.at("radiiMm"), 100000, "radiiMm");
    for (double radius : radii) if (radius <= 0) throw std::runtime_error("ellipsoid radii must be positive");
    const auto result = ellipsoidFromUnitSphere(source, radii); const double expected = 4.0 * pi * radii[0] * radii[1] * radii[2] / 3.0;
    const double measured = volume(result), error = std::abs(measured - expected) / expected;
    if (!std::isfinite(measured) || measured <= 0 || error > 0.005) throw std::runtime_error("Ellipsoid volume exceeds the 0.5% analytic tolerance; source was preserved");
    detail = {{"kind", mode}, {"method", "unit-sphere+gp_GTrsf+BRepBuilderAPI_GTransform"}, {"expectedVolumeMm3", expected}, {"measuredVolumeMm3", measured}, {"relativeVolumeError", error}, {"analyticFacesMayBecomeBSplines", true}};
    return result;
  }
  json normalized = params; const auto box = bounds(source);
  if (mode == "taper" && !normalized.contains("rangeMm")) {
    const int axis = axisIndex(normalized.at("axis")); normalized["rangeMm"] = {box[0][axis], box[1][axis]};
  }
  if ((mode == "taper" || mode == "twist" || mode == "bend") && !normalized.contains("center"))
    normalized["center"] = {(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2, (box[0][2] + box[1][2]) / 2};
  const Field field = parse(normalized); json mapping;
  TopoDS_Shape result;
  try { result = mapNurbs(source, field, mapping); }
  catch (const TrimResidual&) { result = mapNurbs(source, field, mapping, true); }
  const bool valid = BRepCheck_Analyzer(result, true).IsValid();
  const double after = volume(result), ratio = after / before;
  if (!valid) throw std::runtime_error("NURBS mapping did not preserve trimmed BRep validity; maxTrimResidualMm=" +
    mapping.at("maxTrimResidualMm").dump() + "; source was preserved");
  if (!std::isfinite(after) || after <= 0) throw std::runtime_error("Deformation produced no positive material volume (measured " + std::to_string(after) + "); source was preserved");
  // The Jacobian of a full bend is 1 - curvature * (normal - center).
  // Integrating it over the input accounts for an off-centre neutral axis
  // without moving that axis or confusing physical strain with map error.
  double expectedRatio=1.0;
  if (mode=="bend" && box[0][field.axis]>=field.x0-1e-6 && box[1][field.axis]<=field.x1+1e-6) {
    const int n=(field.axis+1)%3;
    const double curvature=field.angle/(field.x1-field.x0);
    for (const auto& corner : box)
      if (1-curvature*(corner[n]-field.center[n])<=0) throw std::runtime_error("Bend folds the material across its axis");
    GProp_GProps mass;
    const double error=BRepGProp::VolumePropertiesGK(source,mass,1e-9,true,true,true,false,false);
    if (!std::isfinite(error)||error<0||error>1e-6) throw std::runtime_error("Could not verify bend centroid");
    expectedRatio=1-curvature*(toArray(mass.CentreOfMass())[n]-field.center[n]);
    if(!std::isfinite(expectedRatio)||expectedRatio<=0) throw std::runtime_error("Invalid bend Jacobian");
    mapping["expectedVolumeRatio"]=expectedRatio;
  }
  if ((mode == "bend" || mode == "twist") && std::abs(ratio / expectedRatio - 1.0) > 0.01)
    throw std::runtime_error("Bend/twist measured volume ratio " + std::to_string(ratio) + " exceeds the 1% volume-preservation gate; source was preserved");
  if (mode == "taper") {
    const double low = std::min(field.scale0, field.scale1), high = std::max(field.scale0, field.scale1);
    if (ratio < low * low * (1 - 0.02) || ratio > high * high * (1 + 0.02)) throw std::runtime_error("Taper volume is outside its cross-section scale bounds; source was preserved");
  }
  detail = {{"kind", mode}, {"method", "NURBS-control-point-map"}, {"mapping", mapping}, {"measuredVolumeMm3", after}, {"volumeRatio", ratio}, {"trimAndBRepValidatedBeforePublish", true}};
  return result;
}
}
