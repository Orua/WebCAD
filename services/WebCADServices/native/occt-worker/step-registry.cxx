#include <Standard_Type.hxx>
#include <Standard_Transient.hxx>
#if defined(_WIN32) && defined(__GNUC__) && defined(OCCT_STATIC_BUILD)
namespace {
// OCCT 7.8.1 static DataExchange maps hold Standard_Type handles until
// teardown. Initialize the registry before those maps, so their destructors
// can still unregister the last handle when a single-job worker exits.
struct StepTypeRegistry {
  StepTypeRegistry() { (void)Standard_Transient::get_type_descriptor(); }
};
__attribute__((init_priority(101))) StepTypeRegistry stepTypeRegistry;
}
#endif
