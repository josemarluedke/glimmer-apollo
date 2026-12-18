import { module, test } from 'qunit';
import { setupRenderingTest } from 'ember-qunit';
import { find, render, settled, waitUntil } from '@ember/test-helpers';
import Component from '@glimmer/component';
import type { TOC } from '@ember/component/template-only';
import { tracked } from '@glimmer/tracking';
import { modifier } from 'ember-modifier';
import { setOwner } from '@ember/owner';
import type Owner from '@ember/owner';
import { useQuery, gql } from 'glimmer-apollo';

import type {
  UserInfoQuery,
  UserInfoQueryVariables,
} from 'test-app/mocks/handlers';

const USER_INFO = gql`
  query UserInfo($id: ID!) {
    user(id: $id) {
      id
      firstName
      lastName
    }
  }
`;

class Toggle {
  @tracked showSecond = false;
}

type QueryResult = ReturnType<
  typeof useQuery<UserInfoQuery, UserInfoQueryVariables>
>;

/**
 * Stands in for a presentational wrapper that branches on the query's state,
 * the way an app-level <Query> component does.
 */
const QueryView: TOC<{ Args: { query: QueryResult } }> = <template>
  {{#if @query.loading}}
    <div data-test-id="loading">Loading</div>
  {{else}}
    <div data-test-id="name">{{@query.data.user.firstName}}</div>
  {{/if}}
</template>;

/**
 * The documented way to stop polling once the data arrives: read the interval
 * from tracked state in the options thunk, and clear it from `onComplete` once
 * the data is actually there -- which means `onComplete` reads back from the
 * very resource that is being set up.
 */
class Poller extends Component {
  // Long enough that a poll never actually fires during the test; the
  // point is only that the thunk reads it and onComplete clears it.
  @tracked pollInterval = 100000;

  query = useQuery<UserInfoQuery, UserInfoQueryVariables>(this, () => [
    USER_INFO,
    {
      variables: { id: '1' },
      pollInterval: this.pollInterval,
      onComplete: this.stopPollingOnceLoaded,
    },
  ]);

  // A stable identity, so re-evaluating the thunk does not churn the resource
  // args and obscure what is being tested here.
  stopPollingOnceLoaded = (): void => {
    if (this.userName && this.pollInterval !== 0) {
      this.pollInterval = 0;
    }
  };

  get userName(): string | undefined {
    return this.query.data?.user?.firstName;
  }

  <template><QueryView @query={{this.query}} /></template>
}

module('Integration | Components | query backtracking', function (hooks) {
  setupRenderingTest(hooks);

  test('onComplete may read the resource back and clear tracked state the thunk read', async function (assert) {
    const toggle = new Toggle();

    await render(
      <template>
        <Poller />
        {{#if toggle.showSecond}}
          <Poller />
        {{/if}}
      </template>
    );

    assert.dom('[data-test-id="name"]').exists({ count: 1 });

    // The first query has completed, so the cache is warm. Mounting a second
    // resource makes Apollo Client 4 replay the cached result synchronously
    // from subscribe(), inside setup() -- the same tracking computation the
    // options thunk just read pollInterval in. onComplete then reads the
    // resource back and writes pollInterval, tripping Ember's backtracking
    // assertion.
    toggle.showSecond = true;
    await settled();

    assert.dom('[data-test-id="name"]').exists({ count: 2 });
  });
});

class UserSwitcher {
  @tracked id = '1';
}

class UserPage extends Component<{ Args: { switcher: UserSwitcher } }> {
  query = useQuery<UserInfoQuery, UserInfoQueryVariables>(this, () => [
    USER_INFO,
    { variables: { id: this.args.switcher.id } },
  ]);

  // Reads the data before anything below reads the query, e.g. to fetch the
  // next page once the current one has rendered.
  readData = modifier((element: HTMLElement) => {
    element.dataset['loaded'] = String(this.query.data !== undefined);
  });

  <template>
    <div {{this.readData}}></div>
    <p
      data-test-id="busy"
      aria-busy={{if this.query.loading "true" "false"}}
    ></p>
    <div data-test-id="name">{{this.query.data.user.firstName}}</div>
  </template>
}

module(
  'Integration | Components | query variables back to a cached result',
  function (hooks) {
    setupRenderingTest(hooks);

    test('switching back to cached variables shows the cached result', async function (assert) {
      const switcher = new UserSwitcher();

      await render(<template><UserPage @switcher={{switcher}} /></template>);
      assert.dom('[data-test-id="name"]').hasText('Cathaline');

      switcher.id = '2';
      await settled();
      assert.dom('[data-test-id="name"]').hasText('Joth');

      // User 1 is cached, so Apollo Client 4 replays it synchronously from
      // subscribe(), inside the update() that the aria-busy read triggers --
      // after the modifier above has already used `data` in this render.
      switcher.id = '1';
      await settled();
      assert.dom('[data-test-id="name"]').hasText('Cathaline');
    });
  }
);

/**
 * Stands in for a service that keeps one skipped query and refetches it on
 * demand, the way a repository's findById() does.
 */
class UserRepository {
  query = useQuery<UserInfoQuery, UserInfoQueryVariables>(this, () => [
    USER_INFO,
    { skip: true },
  ]);

  async find(id: string): Promise<string | undefined> {
    await this.query.refetch({ id });
    return this.query.data?.user?.firstName;
  }
}

class UserLoader extends Component<{ Args: { repository: UserRepository } }> {
  @tracked name?: string;
  @tracked failed = false;

  constructor(owner: Owner, args: { repository: UserRepository }) {
    super(owner, args);
    // Starts loading while the component is being rendered.
    void this.load();
  }

  async load(): Promise<void> {
    try {
      this.name = await this.args.repository.find('2');
    } catch {
      this.failed = true;
    }
  }

  <template>
    {{#if this.failed}}
      <div data-test-id="failed"></div>
    {{/if}}
    <div data-test-id="name">{{this.name}}</div>
  </template>
}

module(
  'Integration | Components | refetching a skipped query while rendering',
  function (hooks) {
    setupRenderingTest(hooks);

    test('a component may refetch a skipped query from its constructor', async function (assert) {
      const repository = new UserRepository();
      setOwner(repository, this.owner);

      await render(
        <template><UserLoader @repository={{repository}} /></template>
      );
      await waitUntil(
        () =>
          find('[data-test-id="failed"]') ||
          find('[data-test-id="name"]')?.textContent.trim()
      );

      assert.dom('[data-test-id="failed"]').doesNotExist();
      assert.dom('[data-test-id="name"]').hasText('Joth');
    });
  }
);
