#pragma once
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepGProp.hxx>
#include <BRepBndLib.hxx>
#include <GProp_GProps.hxx>
#include <Bnd_Box.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS_Shape.hxx>
#include <TopTools_FormatVersion.hxx>
#include <Standard_Version.hxx>
#include <gp_Trsf.hxx>
#include <gp_Vec.hxx>
#include <nlohmann/json.hpp>
#ifdef _WIN32
#include <windows.h>
#include <psapi.h>
#endif
#include <fstream>
#include <iostream>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <stdexcept>
#include <string>
#include <set>
#include "deform.hxx"

using json = nlohmann::json;
static void keys(const json& value, const std::set<std::string>& allowed) {
  if (!value.is_object()) throw std::runtime_error("Expected a strict request object");
  for (auto it=value.begin(); it!=value.end(); ++it) if (!allowed.count(it.key())) throw std::runtime_error("Unknown internal request field");
}
static json measure(const TopoDS_Shape& shape, bool deformation = false) {
  BRepCheck_Analyzer analyzer(shape, true);
  if (shape.IsNull() || !analyzer.IsValid()) throw std::runtime_error("Invalid precise BRep");
  int solids=0; for(TopExp_Explorer ex(shape,TopAbs_SOLID);ex.More();ex.Next()) ++solids;
  if (solids!=1) throw std::runtime_error("Native bridge requires one valid solid per operand and result");
  GProp_GProps props;
  if(!deformation) BRepGProp::VolumeProperties(shape,props);
  const double signedVolume=deformation?webcad::deform::signedVolume(shape):props.Mass();
  const double volume=std::abs(signedVolume);
  if(!std::isfinite(volume)||volume<=0) throw std::runtime_error("Invalid material volume");
  Bnd_Box bounds; BRepBndLib::AddOptimal(shape,bounds,false,false); double x0,y0,z0,x1,y1,z1; bounds.Get(x0,y0,z0,x1,y1,z1);
  BRepClass3d_SolidClassifier classifier(shape);classifier.PerformInfinitePoint(1e-7);
  return {{"valid",true},{"solidCount",solids},{"boundedMaterial",classifier.State()==TopAbs_OUT},{"signedVolumeMm3",signedVolume},{"volumeMm3",volume},{"bounds",{{"min",{x0,y0,z0}},{"max",{x1,y1,z1}}}}};
}
#include "relief_plan.hxx"
#include "boolean_plan.hxx"
#include "seam_blend.hxx"
#include "face_boundary_round.hxx"
#include "relief_shoulder.hxx"
#include "relief_design.hxx"
static TopoDS_Face bindPlanarRoundFace(const TopoDS_Shape& source,const json& intent,double radius) {
 keys(intent,{"kind","point","normal"});
 if(intent.at("kind")!="planar-face-geometric-intent")throw std::runtime_error("Expected explicit planar-face geometric intent");
 const auto point=planPoint(intent.at("point")),normalPoint=planPoint(intent.at("normal"));
 const gp_Vec normal(normalPoint.X(),normalPoint.Y(),normalPoint.Z());
 if(std::abs(normal.Magnitude()-1)>1e-9)throw std::runtime_error("Selected face outward normal must have unit length");
 const auto vertex=BRepBuilderAPI_MakeVertex(point).Vertex();TopoDS_Face selected;int matches=0;
 for(TopExp_Explorer ex(source,TopAbs_FACE);ex.More();ex.Next()){
  const auto face=TopoDS::Face(ex.Current());BRepAdaptor_Surface surface(face,true);if(surface.GetType()!=GeomAbs_Plane)continue;
  gp_Vec outward(surface.Plane().Axis().Direction());if(face.Orientation()==TopAbs_REVERSED)outward.Reverse();
  if(outward.Dot(normal)<1-1e-9)continue;
  BRepExtrema_DistShapeShape distance(vertex,face);distance.Perform();
  if(!distance.IsDone()||distance.NbSolution()<1||distance.Value()>1e-7)continue;
  BRepClass_FaceClassifier domain(face,point,1e-7);if(domain.State()!=TopAbs_IN)continue;
  selected=face;++matches;
 }
 if(matches!=1)throw std::runtime_error("Selected planar face is missing or ambiguous; choose an interior point on one current face");
 const double step=std::max(16e-7,std::min(radius*.001,.001));
 const BRepClass3d_SolidClassifier inside(source,point.Translated(normal.Multiplied(-step)),1e-7),outside(source,point.Translated(normal.Multiplied(step)),1e-7);
 if(inside.State()!=TopAbs_IN||outside.State()!=TopAbs_OUT)throw std::runtime_error("Selected face normal is not outward from the current source material");
 return selected;
}
