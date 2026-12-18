import { Resource } from './resource.ts';
import type {
  ObservableQuery,
  OperationVariables,
  SubscribeToMoreOptions,
  UpdateQueryMapFn,
} from '@apollo/client';
import type { TemplateArgs } from './types';

export default class ObservableResource<
  TData,
  TVariables extends OperationVariables,
  Args extends TemplateArgs,
> extends Resource<Args> {
  private observable?: ObservableQuery<TData, TVariables>;

  protected _setObservable(observable: ObservableQuery<TData, TVariables>) {
    this.observable = observable;
  }

  /**
   * Called after refetch() moves the observable out of standby. Apollo
   * Client then reports a loading result without emitting one.
   */
  protected _leftStandby(): void {}

  refetch = (variables?: Partial<TVariables> | Event) => {
    if (variables instanceof Event) {
      variables = undefined;
    }

    // In Apollo Client 4, refetch() uses a disposable observable that
    // doesn't emit to RxJS subscribers when fetchPolicy is 'standby'.
    // https://github.com/apollographql/apollo-client/pull/12384
    // Use reobserve to permanently switch away from standby so results
    // reach our subscriber. Note: this permanently un-skips the query —
    // after refetch(), the query is no longer in standby and will receive
    // future updates normally.
    if (this.observable?.options.fetchPolicy === 'standby') {
      const reobserved = this.observable.reobserve({
        fetchPolicy: 'network-only',
        // reobserve() replaces variables where refetch() merges them.
        ...(variables
          ? {
              variables: {
                ...this.observable.options.variables,
                ...variables,
              },
            }
          : {}),
      });
      this._leftStandby();
      return reobserved;
    }

    return this.observable?.refetch(variables);
  };

  fetchMore = <
    TFetchData = TData,
    TFetchVars extends OperationVariables = TVariables,
  >(
    fetchMoreOptions: ObservableQuery.FetchMoreOptions<
      TData,
      TVariables,
      TFetchData,
      TFetchVars
    >,
  ) => this.observable?.fetchMore(fetchMoreOptions);

  updateQuery = (mapFn: UpdateQueryMapFn<TData, TVariables>) =>
    this.observable?.updateQuery(mapFn);

  startPolling = (pollInterval: number) => {
    this.observable?.startPolling(pollInterval);
  };

  stopPolling = () => {
    this.observable?.stopPolling();
  };

  subscribeToMore = <
    TSubscriptionData = TData,
    TSubscriptionVariables extends OperationVariables = TVariables,
  >(
    options: SubscribeToMoreOptions<
      TData,
      TSubscriptionVariables,
      TSubscriptionData,
      TVariables
    >,
  ) => this.observable?.subscribeToMore(options);
}
