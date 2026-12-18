/* eslint-disable @typescript-eslint/no-non-null-assertion, @typescript-eslint/unbound-method */
import { module, test } from 'qunit';
import { destroy } from '@ember/destroyable';
import { tracked } from '@glimmer/tracking';
import { setClient, getClient, useQuery, gql } from 'glimmer-apollo';
import { setOwner } from '@ember/owner';
import type Owner from '@ember/owner';
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  NetworkStatus,
  type ErrorLike,
  type WatchQueryFetchPolicy,
  HttpLink,
} from '@apollo/client';
import {
  type UserInfoQuery,
  type UserInfoQueryVariables,
} from '../../app/mocks/handlers';
import sinon from 'sinon';
import { Observable } from 'rxjs';
import { waitUntil } from '@ember/test-helpers';

const USER_INFO = gql`
  query UserInfo($id: ID!) {
    user(id: $id) {
      id
      firstName
      lastName
    }
  }
`;

module('useQuery', function (hooks) {
  let ctx = {};
  const owner: Owner = {} as Owner;

  const link = new HttpLink({
    uri: '/graphql',
  });

  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link,
  });

  hooks.beforeEach(() => {
    ctx = {};
    setOwner(ctx, owner);
    setClient(ctx, client);
  });

  hooks.afterEach(() => {
    destroy(ctx);
  });

  test('it fetches the query', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '1' },
      },
    ]);

    assert.equal(query.loading, true);
    assert.equal(query.data, undefined);
    await query.settled();
    assert.equal(query.loading, false);
    assert.equal(query.error, undefined);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Cathaline',
        id: '1',
        lastName: 'McCoy',
      },
    });
  });

  test('it refetches the query when args change', async function (assert) {
    class Obj {
      @tracked id = '1';
    }
    const vars = new Obj();

    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: vars.id },
      },
    ]);

    assert.equal(query.loading, true);
    assert.equal(query.data, undefined);
    await query.promise;
    assert.equal(query.loading, false);
    assert.equal(query.data?.user?.id, '1');

    vars.id = '2';
    assert.equal(query.loading, true);
    assert.equal(query.data?.user?.id, '1');
    await query.promise;
    assert.equal(query.loading, false);
    assert.equal(query.data?.user?.id, '2');
  });

  test('it reports partial data from the cache, then complete', async function (assert) {
    const partialClient = new ApolloClient({
      cache: new InMemoryCache(),
      link,
    });
    setClient(ctx, partialClient);
    partialClient.writeQuery({
      query: gql`
        query UserFirstName($id: ID!) {
          user(id: $id) {
            id
            firstName
          }
        }
      `,
      variables: { id: '1' },
      data: { user: { __typename: 'User', id: '1', firstName: 'Cathaline' } },
    });

    const lastNames: (string | undefined)[] = [];
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '1' },
        returnPartialData: true,
        onComplete: (data) => lastNames.push(data?.user?.lastName),
      },
    ]);

    assert.equal(query.data?.user?.firstName, 'Cathaline');
    assert.equal(query.data?.user?.lastName, undefined);
    await query.promise;
    assert.equal(query.data?.user?.lastName, 'McCoy');
    assert.deepEqual(lastNames, [undefined, 'McCoy']);
  });

  test('it calls onComplete for the cache replay before a network result that beats the runloop', async function (assert) {
    // The network answers on a microtask, ahead of the runloop tick that the
    // synchronous cache replay is handed to.
    const microtaskLink = new ApolloLink(
      () =>
        new Observable<ApolloLink.Result>((observer) => {
          void Promise.resolve().then(() => {
            observer.next({
              data: {
                user: {
                  __typename: 'User',
                  id: '1',
                  firstName: 'Cathaline',
                  lastName: 'McCoy',
                },
              },
            });
            observer.complete();
          });
        })
    );
    const partialClient = new ApolloClient({
      cache: new InMemoryCache(),
      link: microtaskLink,
    });
    setClient(ctx, partialClient);
    partialClient.writeQuery({
      query: gql`
        query UserFirstName($id: ID!) {
          user(id: $id) {
            id
            firstName
          }
        }
      `,
      variables: { id: '1' },
      data: { user: { __typename: 'User', id: '1', firstName: 'Cathaline' } },
    });

    const lastNames: (string | undefined)[] = [];
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '1' },
        returnPartialData: true,
        onComplete: (data) => lastNames.push(data?.user?.lastName),
      },
    ]);

    await query.promise;
    assert.equal(query.data?.user?.lastName, 'McCoy');
    assert.deepEqual(lastNames, [undefined, 'McCoy']);
    await query.settled();
    assert.deepEqual(lastNames, [undefined, 'McCoy']);
  });

  test('it returns error', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: 'NOT_FOUND' },
      },
    ]);

    assert.equal(query.loading, true);
    assert.equal(query.data, undefined);
    assert.equal(query.error, undefined);
    await query.settled();
    assert.equal(query.loading, false);
    assert.equal(query.error?.message, 'User not found');
    assert.equal(query.data, undefined);
  });

  test('it calls onComplete', async function (assert) {
    let onCompleteCalled: unknown;
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '2' },
        onComplete: (data) => {
          onCompleteCalled = data;
        },
      },
    ]);

    assert.equal(query.data, undefined);
    await query.settled();

    const expectedData = {
      user: {
        __typename: 'User',
        firstName: 'Joth',
        id: '2',
        lastName: 'Maverick',
      },
    };

    assert.deepEqual(query.data as unknown, expectedData);
    assert.deepEqual(onCompleteCalled, expectedData);
  });

  test('it does not call onCompleted if skip is true', async function (assert) {
    const sandbox = sinon.createSandbox();
    const onCompleteCallback = sandbox.fake();
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '2' },
        skip: true,
        onComplete: onCompleteCallback,
      },
    ]);

    await query.settled();
    assert.equal(query.loading, false);
    assert.equal(query.data, undefined);
    assert.equal(onCompleteCallback.callCount, 0);

    sandbox.restore();
  });

  test('it calls onError', async function (assert) {
    let onErrorCalled: ErrorLike;
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: 'NOT_FOUND' },
        onError: (error) => {
          onErrorCalled = error;
        },
      },
    ]);

    assert.equal(query.error, undefined);
    await query.settled();

    const expectedError = 'User not found';
    assert.equal(query.error?.message, expectedError);
    assert.equal(onErrorCalled!.message, expectedError);
  });

  test('it returns error with data', async function (assert) {
    let onCompleteCalled: unknown;
    let onErrorCalled: ErrorLike;
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '2-with-error' },
        errorPolicy: 'all',
        onComplete: (data) => {
          onCompleteCalled = data;
        },
        onError: (error) => {
          onErrorCalled = error;
        },
      },
    ]);

    assert.equal(query.data, undefined);
    await query.settled();

    const expectedData = {
      user: {
        __typename: 'User',
        firstName: 'Joth',
        id: '2',
        lastName: 'Maverick',
      },
    };

    assert.deepEqual(query.data as unknown, expectedData);
    assert.equal(
      onCompleteCalled,
      undefined,
      'onComplete should not be called when there are errors'
    );

    const expectedError = 'Data With Error';
    assert.equal(query.error?.message, expectedError);
    assert.equal(onErrorCalled!.message, expectedError);
  });

  test('it does not trigger query update if args references changes but values are the same', async function (assert) {
    class Obj {
      @tracked id = '1';
    }
    const vars = new Obj();
    const sandbox = sinon.createSandbox();
    const client = getClient(ctx);

    const watchQuery = sandbox.spy(client, 'watchQuery');
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: vars.id },
      },
    ]);

    assert.equal(query.data, undefined);
    await query.settled();

    vars.id = '1';
    await query.settled();

    assert.ok(watchQuery.calledOnce);

    sandbox.restore();
  });

  test('it uses correct client based on clientId option', async function (assert) {
    class Obj {
      @tracked id = '1';
    }
    const vars = new Obj();
    const sandbox = sinon.createSandbox();
    const defaultClient = getClient(ctx);
    const customClient = new ApolloClient({
      cache: new InMemoryCache(),
      link: new HttpLink({
        uri: '/graphql',
      }),
    });
    setClient(ctx, customClient, 'custom-client');

    const defaultClientWatchQuery = sandbox.spy(defaultClient, 'watchQuery');
    const customClientWatchQuery = sandbox.spy(customClient, 'watchQuery');

    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: vars.id },
        clientId: 'custom-client',
      },
    ]);

    await query.settled();
    assert.ok(
      customClientWatchQuery.calledOnce,
      'custom client should be used'
    );
    assert.ok(
      defaultClientWatchQuery.notCalled,
      'default client should not be used'
    );

    sandbox.restore();
  });

  test('it skips running a query when skip is true', async function (assert) {
    class Obj {
      @tracked skip = true;
    }
    const options = new Obj();

    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '1' },
        skip: options.skip,
      },
    ]);

    assert.equal(query.loading, false);
    assert.equal(query.data, undefined);

    options.skip = false;

    assert.equal(query.loading, true);
    assert.equal(query.data, undefined);
    await query.settled();
    assert.equal(query.loading, false);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Cathaline',
        id: '1',
        lastName: 'McCoy',
      },
    });
  });

  test('it does not make network requests when skip is true', async function (assert) {
    const sandbox = sinon.createSandbox();

    const requestSpy = sandbox.fake(link.request);
    sandbox.replace(link, 'request', requestSpy);

    class Obj {
      @tracked skip = false;
      @tracked id = '1';
    }
    const options = new Obj();

    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: options.id },
        skip: options.skip,
      },
    ]);

    assert.equal(query.loading, true);
    assert.equal(query.data, undefined);

    await query.settled();
    assert.equal(query.loading, false);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Cathaline',
        id: '1',
        lastName: 'McCoy',
      },
    });

    options.skip = true;
    options.id = '2';

    await query.settled();
    assert.equal(query.loading, false);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Cathaline',
        id: '1',
        lastName: 'McCoy',
      },
    });
    assert.equal(requestSpy.callCount, 1);

    sandbox.restore();
  });

  test('it treats fetchPolicy standby like skip', async function (assert) {
    class Obj {
      @tracked fetchPolicy: WatchQueryFetchPolicy = 'standby';
    }
    const options = new Obj();

    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '1' },
        fetchPolicy: options.fetchPolicy,
      },
    ]);

    assert.equal(query.loading, false);
    assert.equal(query.data, undefined);

    await query.settled();

    options.fetchPolicy = 'cache-first';
    assert.equal(query.data, undefined);

    await query.settled();
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Cathaline',
        id: '1',
        lastName: 'McCoy',
      },
    });
  });

  test('promise resolves on first emission', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '1-with-delay' },
      },
    ]);

    assert.equal(query.loading, true, 'loading should be true initially');

    await query.promise;
    assert.equal(
      query.loading,
      false,
      'loading should be false after promise resolves'
    );
    assert.ok(query.data?.user, 'data should be present');
  });

  test('result is the result object of Apollo Client', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      { variables: { id: '1' } },
    ]);

    assert.true(query.result.loading);
    assert.strictEqual(query.result.dataState, 'empty');

    await query.settled();

    assert.false(query.result.loading);
    assert.strictEqual(query.result.dataState, 'complete');
    assert.strictEqual(query.result.networkStatus, query.networkStatus);
    assert.strictEqual(query.result.data, query.data);

    if (query.result.dataState === 'complete') {
      // `dataState` narrows `data`: no optional chaining needed.
      assert.strictEqual(query.result.data.user?.firstName, 'Cathaline');
    }
  });

  test('result is the result of Apollo Client while new variables load', async function (assert) {
    class Vars {
      @tracked id = '1';
    }
    const vars = new Vars();
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      { variables: { id: vars.id } },
    ]);

    await query.settled();
    const first = query.data;

    vars.id = '2';

    // Apollo Client reports a new observable with nothing cached as empty.
    assert.true(query.result.loading);
    assert.strictEqual(query.result.dataState, 'empty');
    assert.strictEqual(query.result.data, undefined);
    assert.strictEqual(query.result.networkStatus, NetworkStatus.loading);

    // `data` keeps the previous value while the new variables load.
    assert.true(query.loading);
    assert.strictEqual(query.data, first);

    await query.settled();

    assert.false(query.result.loading);
    assert.strictEqual(query.result.dataState, 'complete');
    assert.strictEqual(query.result.data?.user?.firstName, 'Joth');
    assert.strictEqual(query.data, query.result.data);
  });

  test('result is the result of Apollo Client while the query is skipped', async function (assert) {
    class Options {
      @tracked skip = false;
    }
    const options = new Options();
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      { variables: { id: '1' }, skip: options.skip },
    ]);

    await query.settled();
    const loaded = query.data;
    assert.ok(loaded?.user, 'data is loaded before the skip');

    options.skip = true;

    // Apollo Client reports a query in standby as empty, even with the
    // data in the cache.
    assert.false(query.result.loading);
    assert.strictEqual(query.result.dataState, 'empty');
    assert.strictEqual(query.result.data, undefined);
    assert.strictEqual(query.result.networkStatus, NetworkStatus.ready);

    // `data` keeps the value it had before the skip.
    assert.strictEqual(query.data, loaded);
  });

  test('result is the cached result when the variables go back to cached ones', async function (assert) {
    class Vars {
      @tracked id = '1';
    }
    const vars = new Vars();
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      { variables: { id: vars.id } },
    ]);

    await query.settled();
    vars.id = '2';
    await query.settled();

    // User 1 is cached: Apollo Client replays it right away.
    vars.id = '1';

    assert.false(query.result.loading);
    assert.strictEqual(query.result.dataState, 'complete');
    assert.strictEqual(query.result.data?.user?.firstName, 'Cathaline');
    assert.strictEqual(query.data, query.result.data);
  });

  test('result follows Apollo Client when a skipped query is refetched', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      { variables: { id: '1' }, skip: true },
    ]);

    assert.strictEqual(query.result.dataState, 'empty');
    assert.false(query.result.loading);

    const refetched = query.refetch();

    // refetch() moves the observable out of standby; Apollo Client reports
    // it as loading before the network answers.
    assert.true(query.result.loading);
    assert.strictEqual(query.result.dataState, 'empty');

    await refetched;

    assert.false(query.result.loading);
    assert.strictEqual(query.result.dataState, 'complete');
    assert.strictEqual(query.result.data?.user?.firstName, 'Cathaline');
  });

  test('result is the result of Apollo Client when the query starts skipped', function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      { variables: { id: '1' }, skip: true },
    ]);

    assert.false(query.result.loading);
    assert.strictEqual(query.result.dataState, 'empty');
    assert.strictEqual(query.result.data, undefined);
    assert.strictEqual(query.result.networkStatus, NetworkStatus.ready);
  });

  test('refetch() should work even when skip is true.', async function (assert) {
    const sandbox = sinon.createSandbox();

    const requestSpy = sandbox.fake(link.request);
    sandbox.replace(link, 'request', requestSpy);

    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '1' },
        skip: true,
      },
    ]);

    query.refetch();

    assert.equal(query.loading, false);
    await waitUntil(() => query.data !== undefined);
    assert.ok(requestSpy.calledOnce);
    assert.equal(query.loading, false);
    assert.equal(query.networkStatus, 7);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Cathaline',
        id: '1',
        lastName: 'McCoy',
      },
    });

    sandbox.restore();
  });

  test('refetch(variables) overrides the variables when skip is true', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '1' },
        skip: true,
      },
    ]);

    await query.refetch({ id: '2' });
    await waitUntil(() => query.data !== undefined);

    assert.equal(query.error, undefined);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Joth',
        id: '2',
        lastName: 'Maverick',
      },
    });
  });

  test('refetch(variables) provides the variables when skip is true and none were given', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        skip: true,
      },
    ]);

    await query.refetch({ id: '2' });
    await waitUntil(() => query.data !== undefined);

    assert.equal(query.error, undefined);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Joth',
        id: '2',
        lastName: 'Maverick',
      },
    });
  });

  test('refetch() ignores a DOM event argument when bound to an event handler', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '2' },
      },
    ]);
    await query.settled();

    // `{{on "keyup" this.query.refetch}}` hands the handler the event, not
    // variables. Any event type must be ignored, not just MouseEvent.
    await query.refetch(new KeyboardEvent('keyup'));

    assert.equal(query.error, undefined);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Joth',
        id: '2',
        lastName: 'Maverick',
      },
    });
  });

  test('refetch() ignores a DOM event argument when skip is true', async function (assert) {
    const query = useQuery<UserInfoQuery, UserInfoQueryVariables>(ctx, () => [
      USER_INFO,
      {
        variables: { id: '2' },
        skip: true,
      },
    ]);

    await query.refetch(new KeyboardEvent('keyup'));
    await waitUntil(() => query.data !== undefined);

    assert.equal(query.error, undefined);
    assert.deepEqual(query.data, {
      user: {
        __typename: 'User',
        firstName: 'Joth',
        id: '2',
        lastName: 'Maverick',
      },
    });
  });
});
