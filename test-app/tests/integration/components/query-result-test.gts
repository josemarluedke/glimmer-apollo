import { module, test } from 'qunit';
import { setupRenderingTest } from 'ember-qunit';
import { click, render, waitUntil } from '@ember/test-helpers';
import { on } from '@ember/modifier';
import Component from '@glimmer/component';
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

class SkippedUser extends Component {
  query = useQuery<UserInfoQuery, UserInfoQueryVariables>(this, () => [
    USER_INFO,
    { variables: { id: '1' }, skip: true },
  ]);

  <template>
    <button type="button" {{on "click" this.query.refetch}}>Load</button>
    <p
      data-test-id="busy"
      aria-busy={{if this.query.result.loading "true" "false"}}
    ></p>
    <div data-test-id="name">{{this.query.result.data.user.firstName}}</div>
  </template>
}

module('Integration | Components | query result', function (hooks) {
  setupRenderingTest(hooks);

  test('a template reading result shows a refetch of a skipped query loading', async function (assert) {
    await render(<template><SkippedUser /></template>);
    assert.dom('[data-test-id="busy"]').hasAttribute('aria-busy', 'false');

    // The loading state can be shorter than a polling interval, so record
    // every value the template renders.
    const busy = document.querySelector('[data-test-id="busy"]');
    if (!busy) {
      throw new Error('the busy element is missing');
    }
    const seen: (string | null)[] = [];
    const observer = new MutationObserver(() => {
      seen.push(busy.getAttribute('aria-busy'));
    });
    observer.observe(busy, { attributes: true });

    await click('button');
    // Test waiters don't track refetch(); wait for the data itself.
    await waitUntil(
      () =>
        document.querySelector('[data-test-id="name"]')?.textContent ===
        'Cathaline'
    );
    observer.disconnect();

    assert.deepEqual(seen, ['true', 'false']);
    assert.dom('[data-test-id="name"]').hasText('Cathaline');
  });
});
