// Browser entry point. Shapes stay in the same OCCT heap as Replicad.
#include "geometry.hxx"
#include <emscripten/bind.h>
#include <IGESControl_Reader.hxx>
#include <IGESData_IGESModel.hxx>
#include <TCollection_HAsciiString.hxx>
using emscripten::val;

static std::string ffdControlEnvelope(const TopoDS_Shape& source) {
  json output;
  try { output["report"] = webcad::deform::controlEnvelope(source); }
  catch (const Standard_Failure& error) {
    const char* message = error.GetMessageString();
    output["error"] = message ? message : "OCCT control-point query failed";
  }
  catch (const std::exception& error) { output["error"] = error.what(); }
  return output.dump(-1,' ',false,json::error_handler_t::replace);
}

static val computeGeometry(const TopoDS_Shape& input, const std::string& payload, val notify) {
  std::string stage="validate-source";
  val output=val::object();
  json supportBinding,roundBoundary,shoulderReport,deformReport,reliefDesignReport;
  auto progress=[&](){ if(!notify.isUndefined())notify(stage); };
  auto fail=[&](const std::string& code,const std::string& message,json details=nullptr){
    output.set("error",json{{"code",code},{"message",message},{"stage",stage},{"details",details}}.dump(-1,' ',false,json::error_handler_t::replace));
    return output;
  };
  try {
    const json request=json::parse(payload);
    const auto& params=request.at("params");
    const bool translation=request.at("operation")=="transform"&&request.at("semanticVersion")=="transform.translation-1.0"&&request.at("strategy")=="translation";
    const bool relief=request.at("operation")=="relief"&&(request.at("semanticVersion")=="relief.compiled-contours-1.0"||request.at("semanticVersion")=="relief.compiled-contours-local-patch-1.1"||request.at("semanticVersion")=="relief.compiled-contours-strokes-1.2");
    const bool booleanCut=request.at("operation")=="cut"&&(request.at("semanticVersion")=="boolean.cut-1.0"||request.at("semanticVersion")=="boolean.cut-1.1")&&request.at("strategy")=="multi-source-boolean";
    const bool unionBlend=request.at("operation")=="union"&&(request.at("semanticVersion")=="boolean.union-seam-1.0"||request.at("semanticVersion")=="boolean.union-seam-1.1")&&request.at("strategy")=="multi-source-union-seam";
    const bool localBlend=(request.at("operation")=="fillet"||request.at("operation")=="smoothTransition")&&(request.at("semanticVersion")=="blend.spatial-edges-1.0"||request.at("semanticVersion")=="blend.spatial-edges-1.1")&&request.at("strategy")=="spatial-sharp-edges";
    json unionReport,blendReport;
    const bool faceRound=request.at("operation")=="round"&&request.at("semanticVersion")=="round.planar-boundary-1.0"&&request.at("strategy")=="planar-boundary-cutter";
    const bool shoulder=request.at("operation")=="reliefShoulder"&&request.at("semanticVersion")=="relief.central-shoulder-1.0"&&request.at("strategy")=="source-boundary-replacement";
    const bool deformation=request.at("operation")=="deform"&&request.at("semanticVersion")=="deform.nurbs-1.0"&&request.at("strategy")=="nurbs-control-point-map";
    const bool reliefDesign=request.at("operation")=="reliefDesign"&&request.at("semanticVersion")=="relief.design-fit-brep-1"&&request.at("strategy")=="masked-bspline-face-replacement";
    const bool sourceConvert=request.at("operation")=="reliefSourceConvert"&&request.at("semanticVersion")=="relief.source-convert-1"&&request.at("strategy")=="rgba-area-average";
    if(sourceConvert){
      output.set("report",webcad::relief_design::sourceConvert("/webcad/input.rgba",params).dump());
      return output;
    }
    if(!unionBlend&&!localBlend&&!translation&&!relief&&!booleanCut&&!faceRound&&!shoulder&&!deformation&&!reliefDesign)
      return fail("OPERATION_VERSION_UNSUPPORTED","Unsupported geometry operation");
    const auto before=measure(input,deformation);
    TopoDS_Shape result;json stages=json::array();
    if(translation){
     keys(params,{"x","y","z"});double shift[3];for(int i=0;i<3;i++){shift[i]=params.at(std::string(1,"xyz"[i])).get<double>();if(!std::isfinite(shift[i])||std::abs(shift[i])>100000)throw std::runtime_error("Invalid translation parameter");}
     stage="exact-transform";gp_Trsf transform;transform.SetTranslation(gp_Vec(shift[0],shift[1],shift[2]));BRepBuilderAPI_Transform maker(input,transform,true);if(!maker.IsDone())throw std::runtime_error("Native transform did not complete");result=maker.Shape();
    }else if(deformation){
     stage="deform-nurbs-map";progress();
     result=webcad::deform::run(input,params,request.at("operation"),before.at("volumeMm3").get<double>(),deformReport);
     stages.push_back({{"stage","nurbs-control-point-map"},{"kind",params.at("kind")}});
    }else if(reliefDesign){
     namespace rd=webcad::relief_design;
     auto designed=rd::build(input,rd::quality::withQuality(params),before.at("volumeMm3").get<double>(),[&](const char* name){stage=name;progress();});
     result=designed.shape;reliefDesignReport=designed.report;
     stages.push_back({{"stage","fit-masked-bspline"},{"ms",designed.report.at("timingsMs").at("fit")}});stages.push_back({{"stage","replace-face-exact-trim"},{"trim",designed.report.at("trim")}});
    }else if(unionBlend||localBlend)result=runSeamOperation(input,params,unionBlend,unionReport,blendReport,stage,progress);
    else if(booleanCut)result=runBooleanCut(input,params,stages,stage,progress);
    else if(faceRound){
     keys(params,{"radius","faceIntent"});const double radius=params.at("radius").get<double>();if(!std::isfinite(radius)||radius<=0||radius>10000)throw std::runtime_error("Round boundary requires a bounded positive radius");
     stage="bind-planar-face";progress();const auto face=bindPlanarRoundFace(input,params.at("faceIntent"),radius);
     stage="round-planar-boundary";progress();const auto rounded=webcad_face_round::run(input,face,radius);result=rounded.shape;roundBoundary=rounded.report;
     const auto corners=roundBoundary.at("cornerSemantics");if(corners.at("isolatedSharpTerminationVertices")!=4)throw std::runtime_error("Round corner termination evidence is incomplete");
     roundBoundary["radiusMm"]=roundBoundary.at("requestedRadiusMm");roundBoundary["cornerDetails"]=corners;roundBoundary["cornerSemantics"]="smooth-freeform-patches";roundBoundary["isolatedCornerTerminations"]=corners.at("isolatedSharpTerminationVertices");
    }
    else if(shoulder){
     keys(params,{"widthMm","endProtectionMm","endPolicy","faceIntent"});
     if(params.at("endPolicy")!="retained-step-with-planar-caps")throw std::runtime_error("Shoulder requires explicit retained end-cap policy");
     const double width=params.at("widthMm").get<double>(),protection=params.at("endProtectionMm").get<double>();
     if(!std::isfinite(width)||!std::isfinite(protection)||width<=0||protection<=0||width>10000||protection>10000)throw std::runtime_error("Invalid shoulder dimensions");
     stage="bind-shoulder-step";progress();const auto face=bindPlanarRoundFace(input,params.at("faceIntent"),width);
     TopExp_Explorer solids(input,TopAbs_SOLID);const auto solid=TopoDS::Solid(solids.Current());

     stage="replace-central-shoulder";progress();const auto replacement=webcad::relief_shoulder::run(solid,face,width,protection);
     const auto& spec=replacement.spec;result=replacement.shape;
     const double removed=before.at("volumeMm3").get<double>()-measure(result).at("volumeMm3").get<double>();
     const double expected=replacement.expectedRemovedVolume>0?replacement.expectedRemovedVolume:(replacement.coreEnd-replacement.coreStart)*width/2*(spec.radiusMm*spec.layerHeightMm+22*spec.layerHeightMm*spec.layerHeightMm/35);
     if(removed<=0||std::abs(removed-expected)>std::max(1e-6,expected*1e-6))throw std::runtime_error("Shoulder material removal differs from analytic transition");
     shoulderReport={{"kind","central-cylindrical-shoulder"},{"mechanism",replacement.mechanism},{"fixedRadius",false},{"centralContinuity","G1"},{"endCapContinuity","G0"},{"endPolicy",params.at("endPolicy")},{"widthMm",width},{"widthDirection",replacement.widthDirection},{"endProtectionMm",protection},{"radiusMm",spec.radiusMm},{"layerHeightMm",spec.layerHeightMm},{"retainedSourceFaces",replacement.retainedFaces},{"frameNormalized",replacement.frameNormalized},{"retentionMeaning","unchanged geometry under rigid world pose"},{"removedVolumeMm3",removed},{"expectedRemovedVolumeMm3",expected}};
    }
    else result=runReliefPlan(input,params,request.at("strategy"),stages,stage,progress,request.at("semanticVersion")=="relief.compiled-contours-strokes-1.2",supportBinding);
    stage="validate-result";const auto after=measure(result,deformation);
    if(!after.at("boundedMaterial").get<bool>())return fail("GEOMETRY_INVALID","Unbounded material");
    json report={{"kernelVersion",OCC_VERSION_COMPLETE},{"stages",stages},{"before",before},{"validation",after}};
    if(unionBlend){report["unionReport"]=unionReport;report["blendReport"]=blendReport;report["topologyBinding"]={{"kind","whole-sources"},{"matchCount",params.at("toolPaths").size()+1},{"numericIndicesTransferred",false}};}
    if(localBlend){report["blendReport"]=blendReport;report["topologyBinding"]={{"kind","spatial-sharp-edges"},{"matchCount",1},{"numericIndicesTransferred",false}};}
    if(booleanCut)report["topologyBinding"]={{"kind","whole-sources"},{"matchCount",params.at("toolPaths").size()+1},{"numericIndicesTransferred",false}};
    if(faceRound){report["topologyBinding"]={{"kind","planar-face-geometric-intent"},{"matchCount",1},{"numericIndicesTransferred",false}};report["roundBoundary"]=roundBoundary;}
    if(shoulder){report["topologyBinding"]={{"kind","planar-face-geometric-intent"},{"matchCount",1},{"numericIndicesTransferred",false}};report["shoulderReport"]=shoulderReport;}
    if(reliefDesign){report["topologyBinding"]={{"kind","planar-face-geometric-intent"},{"matchCount",1},{"numericIndicesTransferred",false}};report["reliefDesign"]=reliefDesignReport;}
    if(deformation){report["deformation"]=deformReport;report["warnings"]=json::array();if(deformReport.value("analyticFacesMayBecomeBSplines",false))report["warnings"].push_back("Analytic source faces may be represented as B-spline faces after affine scaling");}
    if(!supportBinding.is_null()){report["supportBinding"]=supportBinding;report["topologyBinding"]["matchCount"]=supportBinding.at("counts").at("matchCount");}
    output.set("report",report.dump());
    output.set("shape",result);
    return output;
  } catch(const webcad::relief_design::Failure& e){return fail(e.code,e.what(),e.details);}
    catch(const webcad_face_round::Failure& e){return fail(e.code,e.what());}
    catch(const BooleanFailure& e){return fail(e.code,e.what(),e.details);}
    catch(const Standard_Failure& e){return fail("OCCT_FAILURE",e.GetMessageString()?e.GetMessageString():"OCCT failure");}
    catch(const std::exception& e){return fail("GEOMETRY_INVALID",e.what());}
}
// IGES is an exchange format. Keep independent sheets and wires as such.
// Transfer directly to BRep v3 in MEMFS, never via a tessellated intermediate.
static std::string importIges() {
  try {
    IGESControl_Reader reader;
    reader.SetReadVisible(false);
    if(reader.ReadFile("/webcad/source.igs")!=IFSelect_RetDone)
      return json{{"error","IGES read failed"}}.dump();
    const auto model=reader.IGESModel();
    if(model.IsNull())return json{{"error","Missing IGES model"}}.dump();
    const auto unit=model->GlobalSection().UnitName();
    const int roots=reader.NbRootsForTransfer();
    const int transferred=reader.TransferRoots();
    const auto shape=reader.OneShape();
    if(transferred<1||shape.IsNull())return json{{"error","No translatable IGES geometry"}}.dump();
    if(!BRepCheck_Analyzer(shape,true).IsValid())return json{{"error","Invalid IGES topology"}}.dump();
    std::ofstream stream("/webcad/result.brep",std::ios::binary);
    stream.precision(17);
    BRepTools::Write(shape,stream,false,false,TopTools_FormatVersion_VERSION_3);
    stream.flush();
    if(!stream||stream.tellp()>128*1024*1024)return json{{"error","BRep exceeds exchange capacity"}}.dump();
    return json{{"roots",roots},{"transferred",transferred},{"sourceUnit",unit.IsNull()?"":unit->ToCString()},
                {"units","mm"},{"valid",true}}.dump(-1,' ',false,json::error_handler_t::replace);
  }catch(const Standard_Failure& e){
    return json{{"error",e.GetMessageString()?e.GetMessageString():"IGES failed"}}.dump(-1,' ',false,json::error_handler_t::replace);
  }catch(const std::exception& e){
    return json{{"error",e.what()}}.dump(-1,' ',false,json::error_handler_t::replace);
  }
}
EMSCRIPTEN_BINDINGS(webcad_geometry) {
  emscripten::function("importIges",&importIges);
  emscripten::function("ffdControlEnvelope",&ffdControlEnvelope);
  emscripten::function("computeGeometry",&computeGeometry);
}
