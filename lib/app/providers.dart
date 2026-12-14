import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../models/app_models.dart';
import '../services/app_repository.dart';

final supabaseProvider = Provider<SupabaseClient>(
  (ref) => Supabase.instance.client,
);
final repositoryProvider = Provider<AppRepository>(
  (ref) => AppRepository(ref.watch(supabaseProvider)),
);
final authStateProvider = StreamProvider<AuthState>(
  (ref) => ref.watch(supabaseProvider).auth.onAuthStateChange,
);
final pagesProvider = FutureProvider<List<FacebookPage>>(
  (ref) => ref.watch(repositoryProvider).getPages(),
);
final selectedPageProvider = FutureProvider<FacebookPage?>(
  (ref) => ref.watch(repositoryProvider).selectedPage(),
);
final publicationsProvider = FutureProvider<List<AuctionPublication>>(
  (ref) => ref.watch(repositoryProvider).getPublications(),
);
final customersProvider = FutureProvider<List<Customer>>(
  (ref) => ref.watch(repositoryProvider).getCustomers(),
);
final ordersProvider =
    AsyncNotifierProvider<OrdersController, List<OrderSummary>>(
      OrdersController.new,
    );
final pendingOrderCountProvider = FutureProvider<int>(
  (ref) => ref.watch(repositoryProvider).getPendingOrdersCount(),
);
final weeklySalesSummaryProvider = FutureProvider<Map<String, int>>(
  (ref) => ref.watch(repositoryProvider).getWeeklySalesSummary(),
);

class OrdersController extends AsyncNotifier<List<OrderSummary>> {
  @override
  Future<List<OrderSummary>> build() =>
      ref.read(repositoryProvider).getOrders();

  Future<void> refresh() async {
    final previous = state.valueOrNull;
    try {
      final rows = await ref.read(repositoryProvider).getOrders();
      state = AsyncData(rows);
    } catch (error, stackTrace) {
      if (previous == null) {
        state = AsyncError(error, stackTrace);
      } else {
        state = AsyncData(previous);
      }
    }
  }
}
final alertsProvider = FutureProvider<List<Map<String, dynamic>>>(
  (ref) => ref.watch(repositoryProvider).getAlerts(),
);
