package expo.modules.t3backgroundkeepalive

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3BackgroundKeepaliveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3BackgroundKeepalive")

    Function("start") { activeCount: Int ->
      val context = appContext.reactContext ?: return@Function false
      T3BackgroundKeepaliveService.startOrUpdate(
        context = context,
        activeCount = activeCount,
        updateOnly = false,
      )
    }

    Function("update") { activeCount: Int ->
      val context = appContext.reactContext ?: return@Function false
      T3BackgroundKeepaliveService.startOrUpdate(
        context = context,
        activeCount = activeCount,
        updateOnly = true,
      )
    }

    Function("heartbeat") {
      T3BackgroundKeepaliveService.heartbeat().toDouble()
    }

    Function("stop") {
      val context = appContext.reactContext ?: return@Function false
      T3BackgroundKeepaliveService.stop(context)
    }

    Function("getStatus") {
      T3BackgroundKeepaliveService.statusSnapshot()
    }
  }
}
